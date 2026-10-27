from concurrent.futures import ThreadPoolExecutor

import pytest
from test_admin_drivers_api import (  # noqa: F401  (fixtures)
    MISSING_UUID, act, admin, api, broadcasts, driver_headers, free_vehicle, log_rows, register,
)

from backend import main

NOT_FOUND = "ไม่พบรถ"
ACTIVE_409 = "รถนี้อยู่ในสถานะ ใช้งานอยู่ ทำรายการนี้ไม่ได้"
DISABLED_409 = "รถนี้อยู่ในสถานะ ปิดใช้ ทำรายการนี้ไม่ได้"
KEYS = {"id", "route_id", "direction", "status", "connection_state", "last_updated",
        "disabled", "disabled_at", "driver"}


@pytest.fixture(autouse=True)
def migrated(api):
    """The fake tables only carry the new columns once migration 005 ran."""
    if main.storage.client is not None:
        for row in main.storage.client.tables["vehicles"]:
            row.setdefault("disabled", False)
            row.setdefault("disabled_at", None)
        main.storage.client.tables.setdefault("vehicle_locations", [])


def vact(api, admin, vehicle_id, action):
    return api.post(f"/api/admin/vehicles/{vehicle_id}/{action}", headers=admin)


def vlist(api, admin, query=""):
    response = api.get(f"/api/admin/vehicles{query}", headers=admin)
    assert response.status_code == 200, response.text
    return response.json()


def start_running(vehicle_id, with_trip=True):
    main.storage.set_vehicle_status(vehicle_id, "running")
    if with_trip and main.storage.client is not None:
        main.storage.start_trip(vehicle_id, "00000000-0000-4000-8000-0000000000a1")


def running_trips(vehicle_id):
    if main.storage.client is None:
        return []
    return [t for t in main.storage.client.tables["trips"]
            if t["vehicle_id"] == vehicle_id and t["status"] == "running"]


def status_of(vehicle_id):
    return main.storage.get_vehicle(vehicle_id)["status"]


ENDPOINTS = [
    ("get", "/api/admin/vehicles"),
    ("post", "/api/admin/vehicles/M-01/disable"),
    ("post", "/api/admin/vehicles/M-01/enable"),
]


@pytest.mark.parametrize("method,path", ENDPOINTS)
def test_every_endpoint_requires_an_admin(api, method, path):
    assert getattr(api, method)(path).status_code == 401
    assert getattr(api, method)(path, headers=driver_headers(api)).status_code == 403


def test_list_shows_disabled_and_drivers_in_any_status(api, admin, free_vehicle):
    account_id = register(api, "pat", "Z-01")  # pending
    assert vact(api, admin, free_vehicle, "disable").status_code == 200
    items = vlist(api, admin)
    assert all(set(item) == KEYS for item in items)
    by_id = {item["id"]: item for item in items}
    assert by_id[free_vehicle]["disabled"] is True and by_id[free_vehicle]["disabled_at"]
    assert by_id[free_vehicle]["driver"] is None
    assert by_id["Z-01"]["driver"] == {"id": account_id, "username": "pat", "status": "pending"}
    assert by_id["Z-01"]["disabled"] is False and by_id["Z-01"]["disabled_at"] is None
    assert "pin_hash" not in str(items)


def test_state_filter_and_invalid_state_is_422(api, admin, free_vehicle):
    vact(api, admin, free_vehicle, "disable")
    everything = {item["id"] for item in vlist(api, admin, "?state=all")}
    disabled = {item["id"] for item in vlist(api, admin, "?state=disabled")}
    active = {item["id"] for item in vlist(api, admin, "?state=active")}
    assert disabled == {free_vehicle}
    assert active == everything - {free_vehicle} and free_vehicle in everything
    assert {item["id"] for item in vlist(api, admin)} == everything
    assert api.get("/api/admin/vehicles?state=bogus", headers=admin).status_code == 422


def test_disable_hides_the_vehicle_publicly_and_keeps_history(api, admin, free_vehicle):
    response = vact(api, admin, free_vehicle, "disable")
    assert response.status_code == 200
    body = response.json()
    assert set(body) == KEYS and body["id"] == free_vehicle
    assert body["disabled"] is True and body["disabled_at"]
    public = api.get("/api/vehicles").json()
    assert free_vehicle not in {item["id"] for item in public}
    assert main.storage.get_vehicle(free_vehicle) is not None  # still stored


def test_disable_a_running_vehicle_stops_the_trip_sets_offline_and_broadcasts(api, admin, free_vehicle, broadcasts):
    start_running(free_vehicle)
    response = vact(api, admin, free_vehicle, "disable")
    assert response.status_code == 200
    assert response.json()["status"] == "offline"
    assert status_of(free_vehicle) == "offline"
    assert running_trips(free_vehicle) == []
    assert len(broadcasts) == 1
    message = broadcasts[0]
    assert message["type"] == "vehicle.status_updated"
    assert message["vehicle"]["id"] == free_vehicle and message["vehicle"]["status"] == "offline"
    assert "disabled" not in message["vehicle"] and "disabled_at" not in message["vehicle"]
    assert "connection_state" in message["vehicle"]


def test_disable_of_an_offline_vehicle_does_not_broadcast(api, admin, free_vehicle, broadcasts):
    main.storage.set_vehicle_status(free_vehicle, "offline")
    assert vact(api, admin, free_vehicle, "disable").status_code == 200
    assert broadcasts == []


def test_disable_twice_is_409_without_a_second_log_row(api, admin, free_vehicle):
    assert vact(api, admin, free_vehicle, "disable").status_code == 200
    second = vact(api, admin, free_vehicle, "disable")
    assert second.status_code == 409 and second.json()["detail"] == DISABLED_409
    assert [r["action"] for r in log_rows()] == ["vehicle.disable"]


def test_concurrent_disable_gives_one_200_and_one_409(api, admin, free_vehicle):
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: vact(api, admin, free_vehicle, "disable"), range(2)))
    assert sorted(r.status_code for r in results) == [200, 409]
    assert [r["action"] for r in log_rows()] == ["vehicle.disable"]


def test_enable_forces_offline_and_closes_stray_trips(api, admin, free_vehicle, broadcasts):
    vact(api, admin, free_vehicle, "disable")
    start_running(free_vehicle)  # a late GPS ping after the disable
    response = vact(api, admin, free_vehicle, "enable")
    assert response.status_code == 200
    body = response.json()
    assert body["disabled"] is False and body["disabled_at"] is None and body["status"] == "offline"
    assert status_of(free_vehicle) == "offline" and running_trips(free_vehicle) == []
    assert free_vehicle in {item["id"] for item in api.get("/api/vehicles").json()}
    assert [r["action"] for r in log_rows()][:1] == ["vehicle.enable"]


def test_enable_of_an_enabled_vehicle_is_409(api, admin, free_vehicle):
    response = vact(api, admin, free_vehicle, "enable")
    assert response.status_code == 409 and response.json()["detail"] == ACTIVE_409
    assert log_rows() == []


@pytest.mark.parametrize("action", ["disable", "enable"])
@pytest.mark.parametrize("vehicle_id", ["NOPE-99", "ไม่มี", "A%00B", MISSING_UUID])
def test_unknown_vehicle_is_404_including_nul_and_thai_ids(api, admin, action, vehicle_id):
    response = vact(api, admin, vehicle_id, action)
    assert response.status_code == 404 and response.json()["detail"] == NOT_FOUND
    assert log_rows() == []


def test_log_row_has_driver_and_was_running_detail(api, admin):
    account_id = register(api, "pat", "Z-01")
    act(api, admin, account_id, "approve")
    start_running("Z-01")
    vact(api, admin, "Z-01", "disable")
    row = log_rows()[0]
    assert row["action"] == "vehicle.disable" and row["target"] == "Z-01"
    assert row["detail"] == {"driver": "pat", "was_running": True}
    idle = "M-02" if main.storage.client is None else "Y-01"
    main.storage.set_vehicle_status(idle, "offline")
    vact(api, admin, idle, "disable")
    other = log_rows()[0]
    assert other["detail"] == {"driver": None, "was_running": False}


def test_log_failure_does_not_fail_the_action(api, admin, free_vehicle, monkeypatch, caplog):
    def broken(*args, **kwargs):
        raise RuntimeError("log table down")

    monkeypatch.setattr(main.storage, "append_admin_log", broken)
    with caplog.at_level("WARNING"):
        response = vact(api, admin, free_vehicle, "disable")
    assert response.status_code == 200 and response.json()["disabled"] is True
    assert any("admin log" in record.getMessage().lower() for record in caplog.records)


def test_broadcast_goes_out_even_if_building_the_response_fails(api, admin, free_vehicle, broadcasts, monkeypatch):
    start_running(free_vehicle)

    def vanished(vehicle_id):
        raise main.HTTPException(status_code=404, detail=NOT_FOUND)

    monkeypatch.setattr(main, "vehicle_view", vanished)
    assert vact(api, admin, free_vehicle, "disable").status_code == 404
    assert len(broadcasts) == 1 and broadcasts[0]["vehicle"]["status"] == "offline"


@pytest.mark.parametrize("action", ["disable", "enable"])
def test_missing_column_gives_a_clear_error(api, admin, free_vehicle, action):
    if main.storage.client is None:
        pytest.skip("the JSON file has no schema")
    for row in main.storage.client.tables["vehicles"]:
        row.pop("disabled", None)
        row.pop("disabled_at", None)
    response = vact(api, admin, free_vehicle, action)
    assert response.status_code == 503
    assert "migration 005" in response.json()["detail"]
    assert log_rows() == []


def test_an_unrelated_error_mentioning_disabled_is_not_the_migration_message(api, free_vehicle, monkeypatch):
    if main.storage.client is None:
        pytest.skip("the JSON file has no schema")
    from fake_supabase import FakeQuery

    def refuse(self, values):
        raise ValueError("vehicle disabled by policy")

    monkeypatch.setattr(FakeQuery, "update", refuse)
    with pytest.raises(ValueError):
        main.storage.set_vehicle_disabled(free_vehicle, True, expected=False)


def test_a_failing_driver_lookup_loses_nothing(api, admin, free_vehicle, broadcasts, monkeypatch, caplog):
    start_running(free_vehicle)
    real = main.storage.list_vehicles_with_drivers
    calls = []

    def flaky():
        calls.append(1)
        if len(calls) == 1:  # the lookup for the log; the response view reads again afterwards
            raise RuntimeError("lookup down")
        return real()

    monkeypatch.setattr(main.storage, "list_vehicles_with_drivers", flaky)
    with caplog.at_level("WARNING"):
        response = vact(api, admin, free_vehicle, "disable")
    assert response.status_code == 200 and response.json()["disabled"] is True
    assert status_of(free_vehicle) == "offline" and running_trips(free_vehicle) == []
    assert len(broadcasts) == 1
    rows = log_rows()
    assert len(rows) == 1 and rows[0]["detail"] == {"driver": None, "was_running": True}
    assert any("driver" in record.getMessage().lower() for record in caplog.records)
