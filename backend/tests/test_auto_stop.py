import asyncio
import time
from datetime import datetime, timedelta, timezone

import pytest

from backend import main
from backend.storage import Storage

LOCATION = {"latitude": 15.2707, "longitude": 104.8465, "accuracy": 20}


def iso_ago(seconds):
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds)).isoformat()


def set_vehicle(vehicle_id="M-01", **changes):
    data = main.read_data()
    vehicle = next(v for v in data["vehicles"] if v["id"] == vehicle_id)
    vehicle.update(changes)
    main.write_data(data)


def vehicle_of(client, vehicle_id="M-01"):
    return next(v for v in client.get("/api/vehicles").json() if v["id"] == vehicle_id)


def sweep():
    return asyncio.run(main.sweep_expired_vehicles())


@pytest.fixture
def broadcasts(monkeypatch):
    sent = []

    async def record(message):
        sent.append(message)

    monkeypatch.setattr(main.manager, "broadcast", record)
    return sent


def silent_running_vehicle(extra_seconds=5):
    set_vehicle(status="running", location=LOCATION, last_updated=iso_ago(main.AUTO_STOP_SECONDS + extra_seconds))


def test_silent_running_vehicle_is_set_offline(client, broadcasts):
    silent_running_vehicle()
    assert sweep() == ["M-01"]
    vehicle = vehicle_of(client)
    assert vehicle["status"] == "offline"
    assert vehicle["connection_state"] == "stopped"
    assert vehicle["location"]["latitude"] == LOCATION["latitude"]


def test_vehicles_within_the_limit_and_demo_vehicles_are_not_swept(client, broadcasts):
    set_vehicle(status="running", location=LOCATION, last_updated=iso_ago(main.AUTO_STOP_SECONDS - 10))
    assert sweep() == []
    assert vehicle_of(client)["status"] == "running"
    demo = vehicle_of(client, "M-02")
    assert demo["last_updated"] is None
    assert demo["status"] == "running"
    assert broadcasts == []


def test_offline_vehicle_is_left_alone(client, broadcasts):
    set_vehicle(status="offline", location=LOCATION, last_updated=iso_ago(main.AUTO_STOP_SECONDS * 10))
    assert sweep() == []
    assert broadcasts == []


def test_sweep_broadcasts_the_status_change(client, broadcasts):
    silent_running_vehicle()
    sweep()
    assert len(broadcasts) == 1
    message = broadcasts[0]
    assert message["type"] == "vehicle.status_updated"
    assert message["vehicle"]["id"] == "M-01"
    assert message["vehicle"]["connection_state"] == "stopped"


def test_sweep_closes_open_trips_of_the_vehicle(client, broadcasts, monkeypatch):
    closed = []
    monkeypatch.setattr(main.storage, "stop_vehicle_trips", closed.append)
    silent_running_vehicle()
    sweep()
    assert closed == ["M-01"]


def test_connection_state_is_stopped_after_the_limit_even_without_a_sweep(client):
    silent_running_vehicle()
    vehicle = vehicle_of(client)
    assert vehicle["status"] == "running"
    assert vehicle["connection_state"] == "stopped"


def test_vehicle_resumes_when_a_location_arrives_after_the_sweep(client, broadcasts, token):
    silent_running_vehicle()
    sweep()
    response = client.post("/api/vehicles/M-01/location", json=LOCATION, headers=token())
    assert response.status_code == 200
    assert response.json()["status"] == "running"
    assert vehicle_of(client)["connection_state"] == "online"


def test_server_lifespan_sweeps_in_the_background(client, broadcasts):
    silent_running_vehicle()
    with client:
        for _ in range(60):
            if vehicle_of(client)["status"] == "offline":
                break
            time.sleep(0.05)
        assert vehicle_of(client)["status"] == "offline"


class FakeQuery:
    def __init__(self):
        self.calls = []

    def table(self, name):
        self.calls.append(("table", name))
        return self

    def update(self, payload):
        self.calls.append(("update", payload))
        return self

    def eq(self, column, value):
        self.calls.append(("eq", column, value))
        return self

    def execute(self):
        self.calls.append(("execute",))
        return self


def test_set_vehicle_status_changes_only_the_status(client):
    set_vehicle(status="running", location=LOCATION, last_updated=iso_ago(1))
    main.storage.set_vehicle_status("M-01", "offline")
    vehicle = vehicle_of(client)
    assert vehicle["status"] == "offline"
    assert vehicle["location"]["latitude"] == LOCATION["latitude"]
    assert vehicle["direction"] == "outbound"


def test_set_vehicle_status_updates_one_row_in_supabase(tmp_path):
    storage = Storage(tmp_path / "data.json")
    storage.client = FakeQuery()
    storage.set_vehicle_status("M-01", "offline")
    calls = storage.client.calls
    assert calls[0] == ("table", "vehicles")
    update = calls[1]
    assert update[0] == "update"
    assert update[1]["status"] == "offline"
    assert update[1]["status_changed_at"]
    assert calls[2:] == [("eq", "id", "M-01"), ("execute",)]


def test_stop_vehicle_trips_closes_running_trips_for_any_driver(tmp_path):
    storage = Storage(tmp_path / "data.json")
    storage.client = FakeQuery()
    storage.stop_vehicle_trips("M-01")
    calls = storage.client.calls
    assert ("table", "trips") in calls
    update = next(call for call in calls if call[0] == "update")
    assert update[1]["status"] == "stopped"
    assert update[1]["stopped_at"]
    assert ("eq", "vehicle_id", "M-01") in calls
    assert ("eq", "status", "running") in calls
    assert not any(call[0] == "eq" and call[1] == "account_id" for call in calls)
    assert calls[-1] == ("execute",)
