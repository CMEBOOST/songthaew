import json

import pytest
from fake_supabase import FakeSupabase

from backend.storage import Storage, StorageConflict

ADMIN_USERNAME = "boss"
SUPABASE_ADMIN_ID = "00000000-0000-4000-8000-0000000000a1"
MISSING_ID = "00000000-0000-4000-8000-00000000ffff"


def vehicle_dict(vehicle_id):
    return {"id": vehicle_id, "route_id": "M", "direction": "outbound", "status": "offline",
            "location": None, "last_updated": None}


@pytest.fixture(params=["json", "supabase"])
def store(request, tmp_path):
    vehicles = [vehicle_dict("V-01"), vehicle_dict("V-02"), vehicle_dict("V-03")]
    if request.param == "json":
        base = {"routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}], "vehicles": vehicles,
                "drivers": [{"id": "driver-boss", "username": ADMIN_USERNAME, "pin_hash": "h", "role": "admin",
                             "vehicle_id": None, "status": "active"}]}
        (tmp_path / "d.json").write_text(json.dumps(base), encoding="utf-8")
        return Storage(tmp_path / "d.json")
    rows = [{"id": item["id"], "route_id": "M", "direction": "outbound", "status": "offline"} for item in vehicles]
    client = FakeSupabase({
        "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}],
        "vehicles": rows,
        "accounts": [{"id": SUPABASE_ADMIN_ID, "username": ADMIN_USERNAME, "pin_hash": "h",
                      "role": "admin", "status": "active", "created_at": "2025-01-01T00:00:00+00:00"}],
    })
    return Storage(tmp_path / "d.json", client=client)


def admin_id(store):
    return "driver-boss" if store.client is None else SUPABASE_ADMIN_ID


def register(store, username, vehicle_id, status="active", created_vehicle=False, new_vehicle=False):
    driver = {"username": username, "pin_hash": "h", "vehicle_id": vehicle_id,
              "status": status, "created_vehicle": created_vehicle}
    return store.create_driver_account(driver, vehicle_dict(vehicle_id) if new_vehicle else None)["id"]


def restamp_accounts(store):
    """Give accounts distinct creation times in registration order (the clock can tie)."""
    if store.client is not None:
        drivers = [row for row in store.client.tables["accounts"] if row["role"] == "driver"]
        for index, row in enumerate(drivers):
            row["created_at"] = f"2026-01-0{index + 1}T00:00:00+00:00"


def vehicle_ids(store):
    return {item["id"] for item in store.list_vehicles()}


def test_list_driver_accounts_filters_by_status_and_hides_admins(store):
    register(store, "alice", "V-01")
    register(store, "pat", "V-02", status="pending")
    restamp_accounts(store)
    everyone = store.list_driver_accounts()
    assert [item["username"] for item in everyone] == ["pat", "alice"]
    assert set(everyone[0]) == {"id", "username", "status", "status_note", "vehicle_id", "route_id",
                                "created_at", "last_login_at"}
    assert everyone[0]["status"] == "pending" and everyone[0]["vehicle_id"] == "V-02"
    assert everyone[0]["route_id"] == "M"
    assert [item["username"] for item in store.list_driver_accounts("pending")] == ["pat"]
    assert [item["username"] for item in store.list_driver_accounts("active")] == ["alice"]
    assert store.list_driver_accounts("inactive") == []
    if store.client is None:
        assert everyone[0]["created_at"] is None and everyone[0]["last_login_at"] is None


def test_set_account_status_records_note_and_clears_it_on_reactivate(store):
    account_id = register(store, "alice", "V-01")
    store.set_account_status(account_id, "inactive", "note-one")
    suspended = store.get_account(account_id)
    assert suspended["status"] == "inactive" and suspended["status_note"] == "note-one"
    store.set_account_status(account_id, "active", "ignored")
    active = store.get_account(account_id)
    assert active["status"] == "active" and active["status_note"] is None
    row = next(item for item in store.list_driver_accounts() if item["id"] == account_id)
    assert row["status_note"] is None
    assert store.get_account(MISSING_ID) is None
    assert store.get_account("driver-nobody") is None


def test_reject_pending_deletes_account_and_created_vehicle(store):
    account_id = register(store, "pat", "NEW-1", status="pending", created_vehicle=True, new_vehicle=True)
    assert "NEW-1" in vehicle_ids(store)
    result = store.reject_pending_account(account_id)
    assert result == {"username": "pat", "vehicle_id": "NEW-1", "vehicle_deleted": True}
    assert store.get_account(account_id) is None
    assert "NEW-1" not in vehicle_ids(store)
    assert not store.driver_exists("pat")


def test_reject_keeps_vehicle_with_history_or_not_created_by_registration(store):
    borrowed = register(store, "pat", "V-02", status="pending")  # picked an existing vehicle
    result = store.reject_pending_account(borrowed)
    assert result == {"username": "pat", "vehicle_id": "V-02", "vehicle_deleted": False}
    assert "V-02" in vehicle_ids(store)
    assert not store.vehicle_driver_exists("V-02")

    used = register(store, "sam", "NEW-2", status="pending", created_vehicle=True, new_vehicle=True)
    if store.client is None:
        vehicle = store.get_vehicle("NEW-2")
        vehicle["location"] = {"latitude": 15.0, "longitude": 104.0, "accuracy": 5}
        store.update_vehicle(vehicle)
    else:
        store.client.tables["vehicle_locations"] = [{"vehicle_id": "NEW-2", "latitude": 15.0, "longitude": 104.0}]
    result = store.reject_pending_account(used)
    assert result == {"username": "sam", "vehicle_id": "NEW-2", "vehicle_deleted": False}
    assert "NEW-2" in vehicle_ids(store)
    assert not store.vehicle_driver_exists("NEW-2")


def test_reject_refuses_non_pending(store):
    account_id = register(store, "alice", "V-01")
    with pytest.raises(StorageConflict) as error:
        store.reject_pending_account(account_id)
    assert error.value.args == ("status",)
    assert store.get_account(account_id) is not None
    with pytest.raises(LookupError):
        store.reject_pending_account(MISSING_ID)


def test_assign_vehicle_moves_ownership_and_frees_old_vehicle(store):
    account_id = register(store, "alice", "V-01")
    assert store.assign_vehicle(account_id, "v-02") == "V-02"
    assert store.get_account(account_id)["vehicle_id"] == "V-02"
    assert not store.vehicle_driver_exists("V-01")
    assert store.vehicle_driver_exists("V-02")
    assert store.assign_vehicle(account_id, "V-02") == "V-02"  # already its own


def test_assign_vehicle_conflicts_and_missing(store):
    first = register(store, "alice", "V-01")
    register(store, "bob", "V-02")
    with pytest.raises(StorageConflict) as error:
        store.assign_vehicle(first, "V-02")
    assert error.value.args == ("vehicle",)
    assert store.get_account(first)["vehicle_id"] == "V-01"
    with pytest.raises(LookupError):
        store.assign_vehicle(first, "NOPE")
    assert store.get_account(first)["vehicle_id"] == "V-01"


def stamp_log(store, times):
    if store.client is not None:
        for row, at in zip(store.client.tables["admin_log"], times):
            row["at"] = at
    else:
        data = store._read_json()
        for row, at in zip(data["admin_log"], times):
            row["at"] = at
        store._write_json(data)


def test_admin_log_round_trip_newest_first_and_purge(store):
    boss = admin_id(store)
    store.append_admin_log(boss, "approve", "alice", {"vehicle_id": "V-01"})
    store.append_admin_log(boss, "suspend", "alice", {"reason": "x"})
    store.append_admin_log("ghost-id", "reject", "pat")
    stamp_log(store, ["2026-01-01T00:00:00+00:00", "2026-01-02T00:00:00+00:00", "2026-01-03T00:00:00+00:00"])
    entries = store.list_admin_log(10)
    assert [item["action"] for item in entries] == ["reject", "suspend", "approve"]
    assert set(entries[0]) == {"at", "admin", "action", "target", "detail"}
    assert entries[0]["admin"] == "ghost-id" and not entries[0]["detail"]
    assert entries[1]["admin"] == ADMIN_USERNAME and entries[1]["detail"] == {"reason": "x"}
    assert entries[2]["target"] == "alice" and entries[2]["at"].startswith("2026-01-01")
    assert [item["action"] for item in store.list_admin_log(2)] == ["reject", "suspend"]
    assert store.purge_old_admin_log("2026-01-03T00:00:00+00:00") == 2
    assert [item["action"] for item in store.list_admin_log(10)] == ["reject"]
    assert store.purge_old_admin_log("2026-01-03T00:00:00+00:00") == 0


def test_json_admin_log_keeps_only_the_latest_thousand(tmp_path):
    old = {"at": "2026-01-01T00:00:00+00:00", "admin_id": "a", "action": "old", "target": "t", "detail": None}
    (tmp_path / "d.json").write_text(json.dumps({
        "routes": [], "vehicles": [], "drivers": [], "admin_log": [old] * 1000,
    }), encoding="utf-8")
    json_store = Storage(tmp_path / "d.json")
    json_store.append_admin_log("a", "newest", "t")
    entries = json_store.list_admin_log(5000)
    assert len(entries) == 1000 and entries[0]["action"] == "newest"


def test_create_driver_account_stores_pending_and_created_vehicle_flag(store):
    created = store.create_driver_account(
        {"username": "pat", "pin_hash": "h", "vehicle_id": "NEW-9", "status": "pending", "created_vehicle": True},
        vehicle_dict("NEW-9"),
    )
    assert created["status"] == "pending"
    account = store.get_account(created["id"])
    assert account["status"] == "pending" and account["created_vehicle"] is True
    assert account["role"] == "driver" and account["vehicle_id"] == "NEW-9"
    if store.client is not None:
        row = next(r for r in store.client.tables["accounts"] if r["username"] == "pat")
        assert row["status"] == "pending" and row["created_vehicle"] is True
    plain = store.create_driver_account({"username": "old", "pin_hash": "h", "vehicle_id": "V-01"}, None)
    assert plain["status"] == "active"
    assert store.get_account(plain["id"])["created_vehicle"] is False


def test_changing_vehicle_then_rejecting_keeps_the_new_fleet_vehicle_and_cleans_the_abandoned_one(store):
    account_id = register(store, "pat", "X-99", status="pending", created_vehicle=True, new_vehicle=True)
    assert store.assign_vehicle(account_id, "v-02") == "V-02"
    assert store.get_account(account_id)["created_vehicle"] is False
    assert "X-99" not in vehicle_ids(store)  # nobody owns it and it has no history
    result = store.reject_pending_account(account_id)
    assert result == {"username": "pat", "vehicle_id": "V-02", "vehicle_deleted": False}
    assert "V-02" in vehicle_ids(store)
    assert store.get_account(account_id) is None


def test_changing_away_from_a_created_vehicle_with_history_keeps_it(store):
    account_id = register(store, "pat", "X-98", status="pending", created_vehicle=True, new_vehicle=True)
    if store.client is None:
        vehicle = store.get_vehicle("X-98")
        vehicle["location"] = {"latitude": 15.0, "longitude": 104.0, "accuracy": 5}
        store.update_vehicle(vehicle)
    else:
        store.client.tables["vehicle_locations"] = [{"vehicle_id": "X-98", "latitude": 15.0, "longitude": 104.0}]
    store.assign_vehicle(account_id, "V-03")
    assert "X-98" in vehicle_ids(store)
    assert not store.vehicle_driver_exists("X-98")
    assert store.get_account(account_id)["created_vehicle"] is False


def test_reassigning_the_same_vehicle_changes_nothing(store):
    account_id = register(store, "pat", "X-97", status="pending", created_vehicle=True, new_vehicle=True)
    store.assign_vehicle(account_id, "x-97")
    assert store.get_account(account_id)["created_vehicle"] is True
    assert "X-97" in vehicle_ids(store)
