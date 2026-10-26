import shutil
from pathlib import Path

import pytest
from accounts_helper import DRIVER_ID, add_account, bearer
from fake_supabase import FakeSupabase

from backend import main
from backend.geometry import detect_direction
from backend.storage import Storage, is_unique_violation

SEED = Path(main.__file__).resolve().parent / "data" / "seed.json"
LINE = {"type": "Feature", "geometry": {"type": "LineString", "coordinates": [[104.0, 15.0], [104.1, 15.1]]}}


@pytest.fixture
def storage(tmp_path):
    client = FakeSupabase({
        "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00",
                    "origin_name": "A", "destination_name": "B"}],
        "route_paths": [{"route_id": "M", "direction": "outbound", "geojson": LINE}],
        "vehicles": [{
            "id": "M-01", "route_id": "M", "direction": "outbound", "status": "running",
            "current_latitude": 15.2, "current_longitude": 104.8, "current_accuracy": 10,
            "last_seen_at": "2026-01-01T00:00:00+00:00", "status_changed_at": "2026-01-01T00:00:00+00:00",
        }],
    })
    return Storage(tmp_path / "d.json", client=client)


def test_read_maps_vehicle_rows(storage):
    vehicle = storage.read()["vehicles"][0]
    assert vehicle["location"] == {"latitude": 15.2, "longitude": 104.8, "accuracy": 10}
    assert vehicle["last_updated"] == "2026-01-01T00:00:00+00:00"
    assert vehicle["status_changed_at"] == "2026-01-01T00:00:00+00:00"
    assert vehicle["route_id"] == "M"


def test_read_routes_include_endpoint_names(storage):
    route = storage.read()["routes"][0]
    assert route["origin_name"] == "A"
    assert route["destination_name"] == "B"
    assert route["color"] == "#f00"


def test_write_updates_vehicle_rows_with_last_seen_at(storage):
    data = storage.read()
    data["vehicles"][0]["last_updated"] = "2026-02-02T00:00:00+00:00"
    data["vehicles"][0]["status"] = "offline"
    storage.write(data)
    row = storage.client.tables["vehicles"][0]
    assert row["last_seen_at"] == "2026-02-02T00:00:00+00:00"
    assert row["status"] == "offline"


def test_set_vehicle_status_sets_status_changed_at(storage):
    storage.set_vehicle_status("M-01", "offline")
    row = storage.client.tables["vehicles"][0]
    assert row["status"] == "offline"
    assert row["status_changed_at"] != "2026-01-01T00:00:00+00:00"


def test_route_geometry_from_route_paths(storage):
    assert storage.route_geometry("M", "outbound") == LINE


def test_route_geometry_missing_direction_returns_none(storage):
    assert storage.route_geometry("M", "inbound") is None


def test_json_mode_route_geometry_reads_file(tmp_path):
    json_storage = Storage(tmp_path / "d.json", seed_file=SEED)
    geometry = json_storage.route_geometry("M", "outbound")
    assert geometry is not None and "coordinates" in str(geometry)
    assert json_storage.route_geometry("7", "inbound") is None


def test_is_unique_violation():
    class E(Exception):
        code = "23505"

    assert is_unique_violation(E())
    assert not is_unique_violation(ValueError())


def test_detect_direction_uses_supplied_geojson():
    vehicle = {"direction": None}
    assert detect_direction(vehicle, {"id": "X"}, 15.0, 104.0, geojson=LINE) == "outbound"
    assert detect_direction(vehicle, {"id": "X"}, 15.1, 104.1, geojson=LINE) == "inbound"


def test_update_location_without_route_path_returns_invalid_geometry_500(storage, monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.setattr(main, "storage", storage)
    storage.client.tables["route_paths"].clear()
    add_account(storage.client, DRIVER_ID, vehicle_id="M-01")
    headers = bearer(DRIVER_ID, "M-01")
    response = TestClient(main.app).post(
        "/api/vehicles/M-01/location", json={"latitude": 15.0, "longitude": 104.0}, headers=headers
    )
    assert response.status_code == 500
    assert response.json()["detail"] == "Route geometry is invalid for M"
