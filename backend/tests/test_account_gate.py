import pytest
from accounts_helper import ADMIN_ID, DRIVER_ID, add_account, bearer
from fake_supabase import FakeSupabase
from fastapi.testclient import TestClient

from backend import auth, main
from backend.storage import Storage

POSITION = {"latitude": 15.1, "longitude": 104.9}
ADMIN_JSON = {"Authorization": "Bearer " + main.create_access_token("admin-default", None, role="admin")}


def change_driver(account_id, **changes):
    data = main.storage._read_json()
    item = next(d for d in data["drivers"] if d["id"] == account_id)
    item.update(changes)
    main.storage._write_json(data)
    auth.clear_account_cache()


def remove_driver(account_id):
    data = main.storage._read_json()
    data["drivers"] = [d for d in data["drivers"] if d["id"] != account_id]
    main.storage._write_json(data)
    auth.clear_account_cache()


def send(client, token):
    return client.post("/api/vehicles/M-01/location", json=POSITION, headers=token("M-01"))


# ---------- JSON mode ----------

def test_active_driver_is_accepted(client, token):
    assert send(client, token).status_code == 200


def test_token_of_an_inactive_driver_is_rejected(client, token):
    change_driver("driver-demo", status="inactive")
    response = send(client, token)
    assert response.status_code == 401
    assert response.json()["detail"] == "This account is no longer active"


def test_token_of_a_deleted_driver_is_rejected(client, token):
    remove_driver("driver-demo")
    assert send(client, token).status_code == 401


def test_rejected_requests_do_not_change_the_vehicle(client, token):
    before = client.get("/api/vehicles").json()
    change_driver("driver-demo", status="inactive")
    send(client, token)
    assert client.get("/api/vehicles").json() == before


def test_token_of_an_inactive_admin_is_rejected(client):
    assert client.get("/api/reports", headers=ADMIN_JSON).status_code == 200
    change_driver("admin-default", status="inactive")
    assert client.get("/api/reports", headers=ADMIN_JSON).status_code == 401


def test_admin_token_is_rejected_after_the_role_changed(client):
    change_driver("admin-default", role="driver")
    response = client.get("/api/reports", headers=ADMIN_JSON)
    assert response.status_code == 401
    assert "sign in again" in response.json()["detail"]


def test_driver_token_cannot_control_a_vehicle_the_driver_no_longer_has(client, token):
    change_driver("driver-demo", vehicle_id="M-02")
    response = send(client, token)
    assert response.status_code == 401
    assert "sign in again" in response.json()["detail"]
    assert response.headers["www-authenticate"] == "Bearer"


def test_an_account_without_a_status_field_counts_as_active(client, token):
    data = main.storage._read_json()
    next(d for d in data["drivers"] if d["id"] == "driver-demo").pop("status", None)
    main.storage._write_json(data)
    auth.clear_account_cache()
    assert send(client, token).status_code == 200


def test_the_answer_is_cached_for_a_short_time(client, token, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(auth.time, "monotonic", lambda: clock[0])
    calls = []
    real = main.storage.account_state
    monkeypatch.setattr(main.storage, "account_state", lambda account_id: calls.append(account_id) or real(account_id))
    assert send(client, token).status_code == 200
    assert send(client, token).status_code == 200
    assert calls == ["driver-demo"]
    # Revoking inside the window is not seen yet, after the window it is.
    data = main.storage._read_json()
    next(d for d in data["drivers"] if d["id"] == "driver-demo")["status"] = "inactive"
    main.storage._write_json(data)
    assert send(client, token).status_code == 200
    clock[0] += auth.ACCOUNT_CACHE_SECONDS + 1
    assert send(client, token).status_code == 401
    assert calls == ["driver-demo", "driver-demo"]


def test_a_failed_check_is_503_and_is_not_cached(client, token, monkeypatch):
    real = main.storage.account_state

    def broken(account_id):
        raise RuntimeError("database down")

    monkeypatch.setattr(main.storage, "account_state", broken)
    assert send(client, token).status_code == 503
    monkeypatch.setattr(main.storage, "account_state", real)
    assert send(client, token).status_code == 200


def test_public_endpoints_need_no_account_check(client, monkeypatch):
    def boom(account_id):
        raise AssertionError("must not look up accounts")

    monkeypatch.setattr(main.storage, "account_state", boom)
    assert client.get("/api/vehicles").status_code == 200
    assert client.get("/api/routes").status_code == 200


# ---------- Supabase mode ----------

@pytest.fixture
def supabase(tmp_path, monkeypatch):
    client = FakeSupabase({"routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}]})
    add_account(client, ADMIN_ID, role="admin")
    add_account(client, DRIVER_ID, vehicle_id="M-01")
    storage = Storage(tmp_path / "unused.json", client=client)
    monkeypatch.setattr(main, "storage", storage)
    return storage


def test_supabase_account_state(supabase):
    assert supabase.account_state(DRIVER_ID) == {"status": "active", "role": "driver", "vehicle_id": "M-01"}
    assert supabase.account_state(ADMIN_ID) == {"status": "active", "role": "admin", "vehicle_id": None}
    assert supabase.account_state("00000000-0000-4000-8000-00000000ffff") is None


def test_supabase_account_state_ignores_uuid_case(supabase):
    assert supabase.account_state(DRIVER_ID.upper())["vehicle_id"] == "M-01"


def test_a_malformed_account_id_never_reaches_the_database(tmp_path):
    class Boom:
        def table(self, name):
            raise AssertionError("must not query")

    storage = Storage(tmp_path / "unused.json", client=Boom())
    for bad in ("driver-demo", "", "' or 1=1 --", "0" * 40):
        assert storage.account_state(bad) is None


def test_supabase_inactive_admin_token_is_rejected(supabase):
    api = TestClient(main.app)
    headers = bearer(ADMIN_ID, None, role="admin")
    assert api.get("/api/reports", headers=headers).status_code == 200
    next(row for row in supabase.client.tables["accounts"] if row["id"] == ADMIN_ID)["status"] = "inactive"
    auth.clear_account_cache()
    assert api.get("/api/reports", headers=headers).status_code == 401


def test_supabase_token_of_an_unknown_account_is_rejected(supabase):
    headers = bearer("00000000-0000-4000-8000-00000000ffff", None, role="admin")
    assert TestClient(main.app).get("/api/reports", headers=headers).status_code == 401
