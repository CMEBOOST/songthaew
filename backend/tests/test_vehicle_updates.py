import pytest
from accounts_helper import add_account
from fake_supabase import FakeSupabase
from fastapi.testclient import TestClient

from backend import main
from backend.storage import Storage

TRACE = {"latitude": 15.1, "longitude": 104.9}


ACCOUNTS = {"M-01": "00000000-0000-4000-8000-000000000001", "M-02": "00000000-0000-4000-8000-000000000002"}


def token(vehicle_id):
    return {"Authorization": "Bearer " + main.create_access_token(ACCOUNTS[vehicle_id], vehicle_id)}


def vehicle_row(vehicle_id):
    return {"id": vehicle_id, "route_id": "M", "direction": "outbound", "status": "running",
            "current_latitude": 15.0, "current_longitude": 104.8, "last_seen_at": None}


@pytest.fixture
def setup(tmp_path, monkeypatch):
    client = FakeSupabase({
        "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}],
        "vehicles": [vehicle_row("M-01"), vehicle_row("M-02")],
        "route_paths": [{"route_id": "M", "direction": "outbound", "geojson": {
            "type": "Feature", "geometry": {"type": "LineString", "coordinates": [[104.8, 15.0], [104.95, 15.2]]}}}],
    })
    for vehicle_id, account_id in ACCOUNTS.items():
        add_account(client, account_id, vehicle_id=vehicle_id)
    storage = Storage(tmp_path / "unused.json", client=client)
    monkeypatch.setattr(main, "storage", storage)
    original = client.table

    def table(name):
        query = original(name)
        if name == "vehicles":
            real = query.execute

            def execute():
                if query.action == "update":
                    updates_ids.append([row["id"] for row in query._matching()])
                return real()

            query.execute = execute
        return query

    updates_ids = []
    client.table = table
    return client, updates_ids, TestClient(main.app)


def stale_read(client, monkeypatch):
    """The handler reads, then another request takes M-02 offline before the handler writes."""
    real = main.storage.get_vehicle

    def read_then_race(vehicle_id):
        vehicle = real(vehicle_id)
        next(row for row in client.tables["vehicles"] if row["id"] == "M-02")["status"] = "offline"
        return vehicle

    monkeypatch.setattr(main.storage, "get_vehicle", read_then_race)


def test_location_update_touches_only_its_vehicle(setup):
    client, update_ids, api = setup
    response = api.post("/api/vehicles/M-01/location", json=TRACE, headers=token("M-01"))
    assert response.status_code == 200
    assert update_ids == [["M-01"]]


def test_location_update_does_not_revert_another_vehicle(setup, monkeypatch):
    client, _, api = setup
    stale_read(client, monkeypatch)
    assert api.post("/api/vehicles/M-01/location", json=TRACE, headers=token("M-01")).status_code == 200
    other = next(row for row in client.tables["vehicles"] if row["id"] == "M-02")
    assert other["status"] == "offline"


def test_status_update_does_not_revert_another_vehicle(setup, monkeypatch):
    client, update_ids, api = setup
    stale_read(client, monkeypatch)
    response = api.post("/api/vehicles/M-01/status", json={"status": "offline"}, headers=token("M-01"))
    assert response.status_code == 200
    assert update_ids == [["M-01"]]
    other = next(row for row in client.tables["vehicles"] if row["id"] == "M-02")
    assert other["status"] == "offline"
