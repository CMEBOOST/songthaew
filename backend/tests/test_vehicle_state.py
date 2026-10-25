from datetime import datetime, timedelta, timezone

from backend import main


def state_of(client, **changes):
    data = main.read_data()
    vehicle = next(v for v in data["vehicles"] if v["id"] == "M-01")
    vehicle.update(changes)
    main.write_data(data)
    vehicles = client.get("/api/vehicles").json()
    return next(v for v in vehicles if v["id"] == "M-01")["connection_state"]


def test_connection_states(client):
    now = datetime.now(timezone.utc)
    assert state_of(client, status="running", last_updated=now.isoformat()) == "online"
    assert state_of(client, status="running", last_updated=(now - timedelta(seconds=31)).isoformat()) == "stale"
    assert state_of(client, status="offline", last_updated=now.isoformat()) == "stopped"
    assert state_of(client, status="running", last_updated=None) == "demo"
