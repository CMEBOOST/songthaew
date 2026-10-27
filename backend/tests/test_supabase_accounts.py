import logging

import bcrypt
import pytest
from fake_supabase import FakeAPIError, FakeSupabase

from backend import main
from backend.storage import Storage, StorageConflict


def hashed(pin):
    return bcrypt.hashpw(pin.encode(), bcrypt.gensalt(rounds=4)).decode()


def make_client(accounts=None, vehicles=None):
    return FakeSupabase(
        {
            "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}],
            "accounts": accounts or [],
            "vehicles": vehicles if vehicles is not None else [],
        },
        unique={
            "accounts": [lambda row: str(row["username"]).lower()],
            "vehicles": [lambda row: row.get("account_id")],
        },
    )


def vehicle_row(vehicle_id="M-01", account_id=None):
    return {"id": vehicle_id, "route_id": "M", "account_id": account_id, "direction": "outbound", "status": "offline"}


@pytest.fixture
def supabase_storage(tmp_path):
    return Storage(tmp_path / "unused.json", client=make_client())


@pytest.fixture
def sb(client, supabase_storage, monkeypatch):
    monkeypatch.setattr(main, "storage", supabase_storage)
    return client


def register(client, username="newbie", vehicle_id="Z-01", pin="1234"):
    return client.post(
        "/api/auth/driver/register",
        json={"username": username, "pin": pin, "route_id": "M", "vehicle_id": vehicle_id},
    )


def login(client, username, pin):
    return client.post("/api/auth/driver", json={"username": username, "pin": pin})


def test_register_creates_account_and_links_vehicle(sb, supabase_storage):
    response = register(sb)
    assert response.status_code == 200
    tables = supabase_storage.client.tables
    assert len(tables["accounts"]) == 1
    account = tables["accounts"][0]
    assert account["username"] == "newbie"
    assert account["pin_hash"].startswith("$2")
    assert response.json()["driver_id"] == account["id"]
    assert [row["account_id"] for row in tables["vehicles"]] == [account["id"]]
    assert tables["vehicles"][0]["id"] == "Z-01"


def test_register_links_existing_unclaimed_vehicle(sb, supabase_storage):
    supabase_storage.client.tables["vehicles"].append(vehicle_row("Z-01"))
    assert register(sb).status_code == 200
    vehicles = supabase_storage.client.tables["vehicles"]
    assert len(vehicles) == 1
    assert vehicles[0]["account_id"] == supabase_storage.client.tables["accounts"][0]["id"]


def test_register_username_differs_only_by_case_conflicts(sb, supabase_storage):
    assert register(sb, "Newbie", "Z-01").status_code == 200
    response = register(sb, "NEWBIE", "Z-02")
    assert response.status_code == 409
    assert response.json()["detail"] == "ชื่อผู้ใช้นี้ถูกใช้แล้ว"
    assert len(supabase_storage.client.tables["accounts"]) == 1
    assert [row["id"] for row in supabase_storage.client.tables["vehicles"]] == ["Z-01"]


def test_underscore_in_username_is_not_a_wildcard(sb, supabase_storage):
    assert register(sb, "a_b", "Z-01").status_code == 200
    assert register(sb, "axb", "Z-02").status_code == 200
    for row in supabase_storage.client.tables["accounts"]:
        row["status"] = "active"  # approved
    assert login(sb, "a_b", "1234").status_code == 200
    assert supabase_storage.find_driver("axb")["username"] == "axb"
    assert supabase_storage.find_driver("a%") is None


def test_register_vehicle_claimed_leaves_no_orphan_account(supabase_storage):
    existing = {"id": "acc-1", "username": "owner", "pin_hash": "x", "role": "driver", "status": "active"}
    supabase_storage.client.tables["accounts"].append(existing)
    supabase_storage.client.tables["vehicles"].append(vehicle_row("Z-01", "acc-1"))
    with pytest.raises(StorageConflict) as error:
        supabase_storage.create_driver_account(
            {"username": "latecomer", "pin_hash": "h", "vehicle_id": "Z-01"}, None
        )
    assert str(error.value) == "vehicle"
    assert supabase_storage.client.tables["accounts"] == [existing]
    assert len(supabase_storage.client.tables["vehicles"]) == 1


def test_failed_link_deletes_account_and_new_vehicle(supabase_storage):
    """If linking updates no row, neither the account nor the vehicle created in this call survive."""
    client = supabase_storage.client
    original_table = client.table

    def table(name):
        query = original_table(name)
        if name == "vehicles":
            real_update = query.update

            def update(values):
                # Someone claims the vehicle just before our link.
                for row in client.tables["vehicles"]:
                    row["account_id"] = "someone-else"
                return real_update(values)

            query.update = update
        return query

    client.table = table
    new_vehicle = {"id": "Z-01", "route_id": "M", "direction": "outbound", "status": "offline", "location": None, "last_updated": None}
    with pytest.raises(StorageConflict) as error:
        supabase_storage.create_driver_account({"username": "late", "pin_hash": "h", "vehicle_id": "Z-01"}, new_vehicle)
    assert str(error.value) == "vehicle"
    assert client.tables["accounts"] == []
    # The vehicle was claimed by someone else in the window, so it must survive.
    assert [(row["id"], row["account_id"]) for row in client.tables["vehicles"]] == [("Z-01", "someone-else")]


def test_username_unique_violation_removes_vehicle_created_here(supabase_storage):
    supabase_storage.client.tables["accounts"].append(
        {"id": "acc-1", "username": "Taken", "pin_hash": "x", "role": "driver", "status": "active"}
    )
    new_vehicle = {"id": "Z-01", "route_id": "M", "direction": "outbound", "status": "offline", "location": None, "last_updated": None}
    with pytest.raises(StorageConflict) as error:
        supabase_storage.create_driver_account({"username": "taken", "pin_hash": "h", "vehicle_id": "Z-01"}, new_vehicle)
    assert str(error.value) == "username"
    assert len(supabase_storage.client.tables["accounts"]) == 1
    assert supabase_storage.client.tables["vehicles"] == []


def test_other_database_errors_propagate(supabase_storage):
    class Broken:
        def table(self, name):
            raise FakeAPIError("boom", "XX000")

    supabase_storage.client = Broken()
    with pytest.raises(FakeAPIError):
        supabase_storage.create_driver_account({"username": "u1234", "pin_hash": "h", "vehicle_id": "Z-01"}, None)


def seed_driver(storage, status="active", pin="1234"):
    storage.client.tables["accounts"].append(
        {"id": "acc-1", "username": "driver", "pin_hash": hashed(pin), "role": "driver", "status": status}
    )
    storage.client.tables["vehicles"].append(vehicle_row("M-01", "acc-1"))


def test_inactive_account_cannot_log_in(sb, supabase_storage):
    seed_driver(supabase_storage, status="inactive")
    assert login(sb, "driver", "1234").status_code == 403
    assert login(sb, "driver", "9999").status_code == 401


def test_inactive_json_account_cannot_log_in(client):
    data = main.storage._read_json()
    for item in data["drivers"]:
        if item["username"] == "driver":
            item["status"] = "inactive"
    main.storage._write_json(data)
    assert login(client, "driver", "1234").status_code == 403
    assert login(client, "driver", "9999").status_code == 401
    assert login(client, "admin", "9999").status_code == 200


def test_login_returns_role_and_vehicle_for_supabase_driver(sb, supabase_storage):
    seed_driver(supabase_storage)
    response = login(sb, "DRIVER", "1234")
    assert response.status_code == 200
    body = response.json()
    assert body["role"] == "driver"
    assert body["vehicle_id"] == "M-01"
    assert body["driver_id"] == "acc-1"
    assert supabase_storage.client.tables["accounts"][0]["last_login_at"]


def test_admin_login_has_no_vehicle(sb, supabase_storage):
    supabase_storage.client.tables["accounts"].append(
        {"id": "acc-admin", "username": "admin", "pin_hash": hashed("4321"), "role": "admin", "status": "active"}
    )
    body = login(sb, "admin", "4321").json()
    assert body["role"] == "admin"
    assert body["vehicle_id"] is None


def test_touch_login_sets_last_login_at_and_swallows_failures(supabase_storage, caplog):
    seed_driver(supabase_storage)
    supabase_storage.touch_login("DRIVER")
    assert supabase_storage.client.tables["accounts"][0]["last_login_at"]

    class Broken:
        def table(self, name):
            raise FakeAPIError("down", "XX000")

    supabase_storage.client = Broken()
    with caplog.at_level(logging.WARNING):
        supabase_storage.touch_login("driver")  # must not raise
    assert caplog.records


def test_login_succeeds_when_touch_login_fails(sb, supabase_storage, monkeypatch):
    seed_driver(supabase_storage)
    original = supabase_storage.client.table

    def table(name):
        query = original(name)
        if name == "accounts":
            real_update = query.update
            query.update = lambda values: (_ for _ in ()).throw(FakeAPIError("down", "XX000")) if "last_login_at" in values else real_update(values)
        return query

    monkeypatch.setattr(supabase_storage.client, "table", table)
    assert login(sb, "driver", "1234").status_code == 200


def test_admin_not_created_without_admin_pin(sb, supabase_storage, monkeypatch, caplog):
    monkeypatch.delenv("ADMIN_PIN", raising=False)
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        main.configure_admin_account()
    assert not any(row["role"] == "admin" for row in supabase_storage.client.tables["accounts"])
    assert any("ADMIN_PIN" in record.getMessage() and record.levelno == logging.WARNING for record in caplog.records)


def test_admin_created_from_admin_pin(sb, supabase_storage, monkeypatch):
    monkeypatch.setenv("ADMIN_PIN", "4321")
    main.configure_admin_account()
    admins = [row for row in supabase_storage.client.tables["accounts"] if row["role"] == "admin"]
    assert [row["username"] for row in admins] == ["admin"]
    assert login(sb, "admin", "4321").status_code == 200


def test_invalid_admin_pin_creates_no_admin(sb, supabase_storage, monkeypatch, caplog):
    monkeypatch.setenv("ADMIN_PIN", "12ab")
    with caplog.at_level(logging.ERROR, logger="uvicorn.error"):
        main.configure_admin_account()
    assert supabase_storage.client.tables["accounts"] == []
    assert any(record.levelno == logging.ERROR for record in caplog.records)
    assert not any("12ab" in record.getMessage() for record in caplog.records)


def test_ensure_admin_account_never_overwrites(supabase_storage):
    supabase_storage.ensure_admin_account("$2b$first")
    supabase_storage.ensure_admin_account("$2b$second")
    admins = supabase_storage.client.tables["accounts"]
    assert len(admins) == 1
    assert admins[0]["pin_hash"] == "$2b$first"


def test_admin_not_overwritten_when_exists(sb, supabase_storage, monkeypatch):
    supabase_storage.client.tables["accounts"].append(
        {"id": "acc-admin", "username": "Admin", "pin_hash": hashed("1111"), "role": "admin", "status": "active"}
    )
    monkeypatch.delenv("ADMIN_PIN", raising=False)
    main.configure_admin_account()
    assert len(supabase_storage.client.tables["accounts"]) == 1
    assert login(sb, "admin", "1111").status_code == 200

    monkeypatch.setenv("ADMIN_PIN", "2222")
    main.configure_admin_account()
    assert len(supabase_storage.client.tables["accounts"]) == 1
    assert login(sb, "admin", "2222").status_code == 200
    assert login(sb, "admin", "1111").status_code == 401


def test_read_drivers_exclude_pin_hash(supabase_storage):
    seed_driver(supabase_storage)
    drivers = supabase_storage.read()["drivers"]
    assert drivers == [{"id": "acc-1", "username": "driver", "vehicle_id": "M-01", "status": "active", "role": "driver"}]


def test_vehicle_driver_exists_is_case_insensitive_and_needs_account(supabase_storage):
    supabase_storage.client.tables["vehicles"].append(vehicle_row("Z-01"))
    assert supabase_storage.vehicle_driver_exists("z-01") is False
    supabase_storage.client.tables["vehicles"][0]["account_id"] = "acc-1"
    assert supabase_storage.vehicle_driver_exists("z-01") is True
    assert supabase_storage.vehicle_driver_exists("Z_01") is False


class RecordingClient:
    def __init__(self):
        self.calls = []

    def table(self, name):
        self.calls.append(name)
        raise AssertionError(f"unexpected query on {name}")


@pytest.mark.parametrize("name", ["ad*", "*", "a*b"])
def test_star_in_a_name_matches_nothing_and_issues_no_query(tmp_path, name):
    storage = Storage(tmp_path / "x.json", client=RecordingClient())
    assert storage.find_driver(name) is None
    assert storage.driver_exists(name) is False
    assert storage.vehicle_driver_exists(name) is False
    storage.touch_login(name)
    storage.set_account_pin_hash(name, "h", role="admin")
    assert storage.client.calls == []


def test_login_with_star_does_not_match_admin(sb, supabase_storage):
    supabase_storage.client.tables["accounts"].append(
        {"id": "acc-admin", "username": "admin", "pin_hash": hashed("4321"), "role": "admin", "status": "active"}
    )
    # The fake has no '*' semantics; emulate PostgREST by making ilike treat '*' as '%'.
    original = supabase_storage.client.table

    def table(name):
        query = original(name)
        real = query.ilike
        query.ilike = lambda column, pattern: real(column, pattern.replace("*", "%"))
        return query

    supabase_storage.client.table = table
    assert login(sb, "ad*", "4321").status_code == 401
    assert login(sb, "admin", "4321").status_code == 200


def test_admin_pin_does_not_touch_non_admin_account_named_admin(sb, supabase_storage, monkeypatch, caplog):
    supabase_storage.client.tables["accounts"].append(
        {"id": "acc-x", "username": "Admin", "pin_hash": "$2b$driver", "role": "driver", "status": "active"}
    )
    monkeypatch.setenv("ADMIN_PIN", "4321")
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        main.configure_admin_account()
    assert supabase_storage.client.tables["accounts"][0]["pin_hash"] == "$2b$driver"
    assert len(supabase_storage.client.tables["accounts"]) == 1
    assert any("admin" in r.getMessage().lower() and r.levelno == logging.WARNING for r in caplog.records)


def test_set_account_pin_hash_with_role_skips_other_roles(supabase_storage):
    supabase_storage.client.tables["accounts"].append(
        {"id": "acc-x", "username": "admin", "pin_hash": "old", "role": "driver", "status": "active"}
    )
    supabase_storage.set_account_pin_hash("admin", "new", role="admin")
    assert supabase_storage.client.tables["accounts"][0]["pin_hash"] == "old"


def test_inactive_wrong_pin_logins_are_recorded_as_failures(sb, supabase_storage):
    seed_driver(supabase_storage, status="inactive")
    statuses = [login(sb, "driver", "9999").status_code for _ in range(6)]
    assert statuses == [401] * 5 + [429]


def test_login_with_nul_username_is_401_not_500(sb):
    assert login(sb, "dri\x00ver", "1234").status_code == 401


def test_registration_rejects_control_characters_in_vehicle_id(sb):
    assert register(sb, vehicle_id="Z\x00-01").status_code == 422
    assert register(sb, username="okdriver", vehicle_id="7-02").status_code == 200


def test_find_driver_reads_status_note_only_for_inactive_accounts_and_survives_a_missing_column(tmp_path):
    client = make_client()
    storage = Storage(tmp_path / "unused.json", client=client)
    real_table = client.table
    selects = []

    def table(name):
        query = real_table(name)
        original = query.select

        def select(columns="*"):
            selects.append((name, columns))
            if "status_note" in columns:
                raise RuntimeError("column accounts.status_note does not exist")
            return original(columns)

        query.select = select
        return query

    client.table = table
    client.tables["accounts"].append({"id": "00000000-0000-4000-8000-0000000000a1", "username": "admin",
                                      "pin_hash": "h", "role": "admin", "status": "active"})
    client.tables["accounts"].append({"id": "00000000-0000-4000-8000-0000000000b1", "username": "sleepy",
                                      "pin_hash": "h", "role": "driver", "status": "inactive"})
    assert storage.find_driver("admin")["status"] == "active"
    assert not any("status_note" in columns for _, columns in selects)
    found = storage.find_driver("sleepy")
    assert found["status"] == "inactive" and found["status_note"] is None
