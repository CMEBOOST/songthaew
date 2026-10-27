import asyncio

import pytest
from accounts_helper import DRIVER_ID, bearer
from test_admin_drivers_api import (  # noqa: F401  (fixtures)
    act, admin, api, broadcasts, free_vehicle, log_rows, login, register, worker_headers,
)
from test_query_counts import counting, setup  # noqa: F401  (fixtures)

from backend import main

LINE = {"type": "Feature", "geometry": {"type": "LineString", "coordinates": [[104.8, 15.0], [104.95, 15.2]]}}
BODY = {"latitude": 15.1, "longitude": 104.9}
DISABLED_DETAIL = "รถคันนี้ถูกปิดใช้ ติดต่อผู้ดูแล"


def disable(vehicle_id, storage=None):
    storage = storage or main.storage
    if storage.client is not None:  # the fake tables only carry the column once the migration ran
        for row in storage.client.tables["vehicles"]:
            row.setdefault("disabled", False)
            row.setdefault("disabled_at", None)
    assert storage.set_vehicle_disabled(vehicle_id, True, expected=False) is True


@pytest.fixture(autouse=True)
def route_paths_table(api):
    if main.storage.client is not None:
        tables = main.storage.client.tables
        tables.setdefault("vehicle_locations", [])
        tables.setdefault("route_paths", []).append({"route_id": "M", "direction": "outbound", "geojson": LINE})


@pytest.fixture
def driver(api, admin):
    """An approved driver of Z-01 with a token, plus the vehicle id."""
    account_id = register(api)
    act(api, admin, account_id, "approve")
    return account_id, worker_headers(api)


def test_public_list_hides_disabled_and_never_leaks_the_flag(api, driver):
    before = {item["id"] for item in api.get("/api/vehicles").json()}
    assert "Z-01" in before
    disable("Z-01")
    listed = api.get("/api/vehicles").json()
    assert {item["id"] for item in listed} == before - {"Z-01"}
    assert all("disabled" not in item and "disabled_at" not in item for item in listed)


def test_websocket_messages_do_not_carry_the_flag(api, driver):
    vehicle = main.storage.get_vehicle("Z-01")
    assert "disabled" in vehicle
    shown = main.public_vehicle(vehicle)
    assert "disabled" not in shown and "disabled_at" not in shown
    assert shown["id"] == "Z-01" and "connection_state" in shown


def test_sweeper_skips_a_disabled_running_vehicle(api, driver, broadcasts):
    _, headers = driver
    assert api.post("/api/vehicles/Z-01/location", json=BODY, headers=headers).status_code == 200
    vehicle = main.storage.get_vehicle("Z-01")
    vehicle["last_updated"] = "2000-01-01T00:00:00+00:00"
    main.storage.update_vehicle(vehicle)
    disable("Z-01")
    broadcasts.clear()
    assert asyncio.run(main.sweep_expired_vehicles()) == []
    assert main.storage.get_vehicle("Z-01")["status"] == "running"
    assert broadcasts == []


def test_register_with_a_disabled_vehicle_id_is_409_and_creates_nothing(api, free_vehicle):
    disable(free_vehicle)
    response = api.post(
        "/api/auth/driver/register",
        json={"username": "fresh", "pin": "1234", "route_id": "M", "vehicle_id": free_vehicle},
    )
    assert response.status_code == 409
    assert response.json()["detail"] == "รหัสรถนี้ถูกปิดใช้"
    assert main.storage.driver_exists("fresh") is False
    assert not main.storage.vehicle_driver_exists(free_vehicle)


def test_location_of_a_disabled_vehicle_is_409_with_code_and_writes_nothing(api, driver, broadcasts):
    _, headers = driver
    disable("Z-01")
    before = main.storage.get_vehicle("Z-01")
    response = api.post("/api/vehicles/Z-01/location", json=BODY, headers=headers)
    assert response.status_code == 409
    assert response.json() == {"detail": DISABLED_DETAIL, "code": "vehicle_disabled"}
    after = main.storage.get_vehicle("Z-01")
    assert after["location"] == before["location"] and after["status"] == before["status"]
    assert after["last_updated"] == before["last_updated"]
    assert broadcasts == []
    if main.storage.client is not None:
        assert main.storage.client.tables.get("vehicle_locations", []) == []


def test_status_offline_of_a_disabled_vehicle_is_409(api, driver, broadcasts):
    _, headers = driver
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    disable("Z-01")
    broadcasts.clear()
    for status in ("offline", "running"):
        response = api.post("/api/vehicles/Z-01/status", json={"status": status}, headers=headers)
        assert response.status_code == 409
        assert response.json() == {"detail": DISABLED_DETAIL, "code": "vehicle_disabled"}
    assert main.storage.get_vehicle("Z-01")["status"] == "running"
    assert broadcasts == []


def test_other_vehicles_are_unaffected(api, admin):
    first = register(api, "one", "Z-01")
    second = register(api, "two", "Z-02")
    for account_id in (first, second):
        act(api, admin, account_id, "approve")
    other = worker_headers(api, "two")
    disable("Z-01")
    assert api.post("/api/vehicles/Z-02/location", json=BODY, headers=other).status_code == 200
    assert api.post("/api/vehicles/Z-02/status", json={"status": "offline"}, headers=other).status_code == 200
    assert "Z-02" in {item["id"] for item in api.get("/api/vehicles").json()}


def test_location_query_count_is_unchanged_for_a_disabled_vehicle(setup):
    client, storage, api = setup
    headers = bearer(DRIVER_ID, "M-01")
    assert api.post("/api/vehicles/M-01/location", json=BODY, headers=headers).status_code == 200  # warm caches
    disable("M-01", storage)
    counts = counting(client)
    response = api.post("/api/vehicles/M-01/location", json=BODY, headers=headers)
    assert response.status_code == 409
    assert counts[("vehicles", "select")] <= 1
    assert counts[("vehicles", "update")] == 0
    assert counts[("routes", "select")] == 0
    assert counts[("route_paths", "select")] == 0
    assert counts[("vehicle_locations", "insert")] == 0
    assert sum(counts.values()) <= 1


def test_self_endpoint_returns_disabled_for_the_driver_only(api, driver, admin):
    _, headers = driver
    response = api.get("/api/vehicles/Z-01/self", headers=headers)
    assert response.status_code == 200
    assert set(response.json()) == {"id", "route_id", "direction", "status", "disabled"}
    assert response.json()["id"] == "Z-01" and response.json()["disabled"] is False
    disable("Z-01")
    assert api.get("/api/vehicles/Z-01/self", headers=headers).json()["disabled"] is True
    other = register(api, "two", "Z-02")
    act(api, admin, other, "approve")
    assert api.get("/api/vehicles/Z-01/self", headers=worker_headers(api, "two")).status_code == 403
    assert api.get("/api/vehicles/Z-01/self").status_code in (401, 403)


def test_change_vehicle_to_a_disabled_vehicle_is_409(api, admin, driver, free_vehicle):
    account_id, _ = driver
    disable(free_vehicle)
    response = act(api, admin, account_id, "vehicle", {"vehicle_id": free_vehicle})
    assert response.status_code == 409
    assert response.json()["detail"] == "รถคันนี้ถูกปิดใช้"
