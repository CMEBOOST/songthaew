import json

import pytest
from fake_supabase import FakeSupabase

from backend.storage import Storage, StorageConflict

SUPABASE_ADMIN_ID = "00000000-0000-4000-8000-0000000000a1"


def vehicle_dict(vehicle_id):
    return {"id": vehicle_id, "route_id": "M", "direction": "outbound", "status": "offline",
            "location": None, "last_updated": None}


@pytest.fixture(params=["json", "supabase"])
def store(request, tmp_path):
    vehicles = [vehicle_dict("V-01"), vehicle_dict("V-02"), vehicle_dict("V-03")]
    if request.param == "json":
        base = {"routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}], "vehicles": vehicles,
                "drivers": [{"id": "driver-boss", "username": "boss", "pin_hash": "h", "role": "admin",
                             "vehicle_id": None, "status": "active"}]}
        (tmp_path / "d.json").write_text(json.dumps(base), encoding="utf-8")
        return Storage(tmp_path / "d.json")
    rows = [{"id": item["id"], "route_id": "M", "direction": "outbound", "status": "offline",
             "disabled": False, "disabled_at": None} for item in vehicles]
    client = FakeSupabase({
        "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}],
        "vehicles": rows,
        "accounts": [{"id": SUPABASE_ADMIN_ID, "username": "boss", "pin_hash": "h",
                      "role": "admin", "status": "active", "created_at": "2025-01-01T00:00:00+00:00"}],
    })
    return Storage(tmp_path / "d.json", client=client)


def register(store, username, vehicle_id, status="active", created_vehicle=False, new_vehicle=False):
    driver = {"username": username, "pin_hash": "h", "vehicle_id": vehicle_id,
              "status": status, "created_vehicle": created_vehicle}
    return store.create_driver_account(driver, vehicle_dict(vehicle_id) if new_vehicle else None)["id"]


def vehicle_ids(store):
    return {item["id"] for item in store.list_vehicles()}


def test_vehicle_without_the_field_counts_as_enabled(store):
    vehicle = store.get_vehicle("V-01")
    assert vehicle["disabled"] is False and vehicle["disabled_at"] is None
    assert all(item["disabled"] is False and item["disabled_at"] is None for item in store.list_vehicles())


def test_list_vehicles_can_hide_disabled(store):
    assert store.set_vehicle_disabled("V-02", True, expected=False) is True
    assert {item["id"] for item in store.list_vehicles()} == {"V-01", "V-02", "V-03"}
    assert {item["id"] for item in store.list_vehicles(include_disabled=True)} == {"V-01", "V-02", "V-03"}
    assert {item["id"] for item in store.list_vehicles(include_disabled=False)} == {"V-01", "V-03"}
    assert store.get_vehicle("V-02")["disabled"] is True


def test_set_vehicle_disabled_is_guarded_by_expected_state(store):
    assert store.set_vehicle_disabled("V-01", True, expected=False) is True
    stamped = store.get_vehicle("V-01")
    assert stamped["disabled"] is True and stamped["disabled_at"]
    assert store.set_vehicle_disabled("V-01", True, expected=False) is False
    assert store.set_vehicle_disabled("V-01", False, expected=True) is True
    cleared = store.get_vehicle("V-01")
    assert cleared["disabled"] is False and cleared["disabled_at"] is None
    assert store.set_vehicle_disabled("V-01", False, expected=True) is False
    assert store.set_vehicle_disabled("NOPE", True, expected=False) is False


def test_update_vehicle_never_overwrites_disabled(store):
    stale = store.get_vehicle("V-01")
    assert stale["disabled"] is False
    assert store.set_vehicle_disabled("V-01", True, expected=False) is True
    stale["status"] = "running"
    stale["location"] = {"latitude": 15.0, "longitude": 104.0, "accuracy": 5}
    store.update_vehicle(stale)
    after = store.get_vehicle("V-01")
    assert after["disabled"] is True and after["disabled_at"]
    assert after["status"] == "running" and after["location"]["latitude"] == 15.0


def test_vehicle_to_row_does_not_write_the_flag():
    row = Storage._vehicle_to_row({**vehicle_dict("V-01"), "disabled": True, "disabled_at": "2026-01-01T00:00:00+00:00"})
    assert "disabled" not in row and "disabled_at" not in row


def test_list_vehicles_with_drivers_matches_any_account_status_and_case(store):
    active = register(store, "alice", "V-01")
    pending = register(store, "pat", "V-02", status="pending")
    result = {item["id"]: item for item in store.list_vehicles_with_drivers()}
    assert set(result) == {"V-01", "V-02", "V-03"}
    assert result["V-01"]["driver"] == {"id": active, "username": "alice", "status": "active"}
    assert result["V-02"]["driver"] == {"id": pending, "username": "pat", "status": "pending"}
    assert result["V-03"]["driver"] is None
    assert result["V-01"]["disabled"] is False and "disabled_at" in result["V-01"]
    if store.client is None:  # the stored vehicle id may differ in case
        data = store._read_json()
        next(d for d in data["drivers"] if d["username"] == "alice")["vehicle_id"] = "v-01"
        store._write_json(data)
        assert {i["id"]: i for i in store.list_vehicles_with_drivers()}["V-01"]["driver"]["username"] == "alice"


def test_assign_vehicle_to_a_disabled_vehicle_conflicts(store):
    account_id = register(store, "alice", "V-01")
    store.set_vehicle_disabled("V-02", True, expected=False)
    with pytest.raises(StorageConflict) as error:
        store.assign_vehicle(account_id, "v-02")
    assert error.value.args == ("disabled",)
    assert store.get_account(account_id)["vehicle_id"] == "V-01"


def test_reject_keeps_a_disabled_created_vehicle(store):
    account_id = register(store, "pat", "NEW-1", status="pending", created_vehicle=True, new_vehicle=True)
    assert store.set_vehicle_disabled("NEW-1", True, expected=False) is True
    result = store.reject_pending_account(account_id)
    assert result == {"username": "pat", "vehicle_id": "NEW-1", "vehicle_deleted": False}
    assert "NEW-1" in vehicle_ids(store)
    assert store.get_vehicle("NEW-1")["disabled"] is True


def test_abandoned_disabled_vehicle_is_not_deleted_on_reassign(store):
    account_id = register(store, "pat", "X-99", status="pending", created_vehicle=True, new_vehicle=True)
    assert store.set_vehicle_disabled("X-99", True, expected=False) is True
    assert store.assign_vehicle(account_id, "V-03") == "V-03"
    assert "X-99" in vehicle_ids(store)
    assert store.get_vehicle("X-99")["disabled"] is True


def test_reads_work_when_the_column_is_missing(tmp_path):
    rows = [{"id": "V-01", "route_id": "M", "direction": "outbound", "status": "offline", "account_id": None}]
    client = FakeSupabase({"routes": [], "vehicles": rows, "accounts": []})
    store = Storage(tmp_path / "d.json", client=client)
    assert "disabled" not in client.tables["vehicles"][0]
    vehicles = store.list_vehicles(include_disabled=False)
    assert [item["id"] for item in vehicles] == ["V-01"]
    assert vehicles[0]["disabled"] is False and vehicles[0]["disabled_at"] is None
    assert store.get_vehicle("V-01")["disabled"] is False
    assert store.list_vehicles_with_drivers()[0]["driver"] is None
    with pytest.raises(RuntimeError, match="005"):
        store.set_vehicle_disabled("V-01", True, expected=False)
