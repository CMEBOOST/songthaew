import bcrypt
import pytest
from accounts_helper import bearer
from fake_supabase import FakeSupabase

from backend import auth, main
from backend.storage import Storage

PENDING_DETAIL = "บัญชีรอการอนุมัติจากผู้ดูแล"


def hashed(pin):
    return bcrypt.hashpw(pin.encode(), bcrypt.gensalt(rounds=4)).decode()


def make_supabase_storage(tmp_path):
    client = FakeSupabase(
        {
            "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}],
            "accounts": [],
            "vehicles": [],
        },
        unique={
            "accounts": [lambda row: str(row["username"]).lower()],
            "vehicles": [lambda row: row.get("account_id")],
        },
    )
    return Storage(tmp_path / "unused.json", client=client)


@pytest.fixture(params=["json", "supabase"])
def api(request, client, tmp_path, monkeypatch):
    """The API test client against JSON storage, then against the fake Supabase."""
    if request.param == "supabase":
        monkeypatch.setattr(main, "storage", make_supabase_storage(tmp_path))
    return client


def register(client, username="newbie", vehicle_id="Z-01", pin="1234"):
    return client.post(
        "/api/auth/driver/register",
        json={"username": username, "pin": pin, "route_id": "M", "vehicle_id": vehicle_id},
    )


def login(client, username="newbie", pin="1234"):
    return client.post("/api/auth/driver", json={"username": username, "pin": pin})


def set_status(status, note=None, username="newbie"):
    """Change a registered account's status directly in whichever storage is active."""
    storage = main.storage
    if storage.client is None:
        data = storage._read_json()
        for item in data["drivers"]:
            if item["username"] == username:
                item["status"] = status
                item["status_note"] = note
        storage._write_json(data)
    else:
        for row in storage.client.tables["accounts"]:
            if row["username"] == username:
                row["status"] = status
                row["status_note"] = note
    auth.clear_account_cache()


def stored_account(username="newbie"):
    storage = main.storage
    if storage.client is None:
        return next(item for item in storage._read_json()["drivers"] if item["username"] == username)
    return next(row for row in storage.client.tables["accounts"] if row["username"] == username)


def test_register_creates_pending_account_and_claims_vehicle(api):
    response = register(api)
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "pending"
    assert body["vehicle_id"] == "Z-01" and body["route_id"] == "M"
    account = stored_account()
    assert account["status"] == "pending"
    assert account["created_vehicle"] is True
    assert main.storage.vehicle_driver_exists("Z-01")


def test_register_for_existing_vehicle_does_not_mark_it_created(api):
    # JSON seed already has the unclaimed vehicle M-02; the fake Supabase gets an unclaimed Z-01 row.
    if main.storage.client is not None:
        main.storage.client.tables["vehicles"].append(
            {"id": "Z-01", "route_id": "M", "account_id": None, "direction": "outbound", "status": "offline"}
        )
        assert register(api).status_code == 200
    else:
        assert register(api, vehicle_id="M-02").status_code == 200
    assert stored_account()["created_vehicle"] is False


def test_pending_login_with_right_pin_is_403_with_message_and_code(api):
    register(api)
    response = login(api)
    assert response.status_code == 403
    assert response.json() == {"detail": PENDING_DETAIL, "code": "account_pending"}
    assert "access_token" not in response.json()


def test_pending_login_with_wrong_pin_is_401_like_unknown_user(api):
    register(api)
    wrong = login(api, pin="9999")
    unknown = login(api, username="nobody", pin="9999")
    assert wrong.status_code == 401 and unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_wrong_pin_on_pending_account_still_counts_toward_the_limiter(api):
    register(api)
    assert [login(api, pin="9999").status_code for _ in range(5)] == [401] * 5
    assert login(api, pin="9999").status_code == 429


def test_suspended_login_shows_reason_and_code(api):
    register(api)
    set_status("inactive", "ค้างชำระ")
    response = login(api)
    assert response.status_code == 403
    assert response.json() == {"detail": "บัญชีถูกระงับ: ค้างชำระ", "code": "account_suspended"}

    set_status("inactive", None)
    assert login(api).json() == {"detail": "บัญชีถูกระงับ", "code": "account_suspended"}
    assert login(api, pin="9999").status_code == 401


def test_403_for_pending_does_not_count_as_a_failed_login(api):
    register(api)
    assert [login(api).status_code for _ in range(8)] == [403] * 8
    set_status("active")
    assert login(api).status_code == 200


def test_pending_403_resets_the_per_user_counter(api):
    register(api)
    for _ in range(4):
        assert login(api, pin="9999").status_code == 401
    assert login(api).status_code == 403
    for _ in range(4):
        assert login(api, pin="9999").status_code == 401


def test_approved_account_can_log_in(api):
    register(api)
    set_status("active")
    response = login(api)
    assert response.status_code == 200
    assert response.json()["vehicle_id"] == "Z-01"


def test_pending_account_token_is_refused(api):
    created = register(api).json()
    headers = bearer(created["driver_id"], created["vehicle_id"])
    set_status("active")
    ok = api.post("/api/vehicles/Z-01/status", json={"status": "offline"}, headers=headers)
    assert ok.status_code == 200
    set_status("pending")
    refused = api.post("/api/vehicles/Z-01/status", json={"status": "offline"}, headers=headers)
    assert refused.status_code == 401


def test_find_driver_exposes_status_note(api):
    register(api)
    set_status("inactive", "เหตุผล")
    assert main.storage.find_driver("newbie")["status_note"] == "เหตุผล"


def test_invalidate_account_drops_only_that_entry():
    auth.clear_account_cache()
    auth._account_cache["a"] = (1.0, {"status": "active"})
    auth._account_cache["b"] = (1.0, {"status": "active"})
    auth.invalidate_account("a")
    assert list(auth._account_cache) == ["b"]
    auth.invalidate_account("missing")
    assert list(auth._account_cache) == ["b"]
    auth.clear_account_cache()
