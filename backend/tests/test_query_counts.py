"""How many Supabase round trips each request makes; every one costs a network call, so the numbers are pinned."""
import collections

import pytest
from accounts_helper import DRIVER_ID, add_account, bearer
from fake_supabase import FakeSupabase
from fastapi.testclient import TestClient

from backend import main
from backend.storage import Storage

LINE = {"type": "Feature", "geometry": {"type": "LineString", "coordinates": [[104.8, 15.0], [104.95, 15.2]]}}


def make_client():
    client = FakeSupabase({
        "routes": [
            {"id": "M", "name": "Mor", "label": "L", "color": "#f00", "origin_name": "A", "destination_name": "B"},
            {"id": "7", "name": "Seven", "label": "L7", "color": "#70f"},
        ],
        "vehicles": [
            {"id": "M-01", "route_id": "M", "direction": "outbound", "status": "offline"},
            {"id": "M-02", "route_id": "M", "direction": "inbound", "status": "offline"},
        ],
        "route_paths": [{"route_id": "M", "direction": "outbound", "geojson": LINE}],
    })
    add_account(client, DRIVER_ID, vehicle_id="M-01")
    return client


def counting(client):
    counts = collections.Counter()
    original = client.table

    def table(name):
        query = original(name)
        real = query.execute

        def execute():
            counts[(name, query.action)] += 1
            return real()

        query.execute = execute
        return query

    client.table = table
    return counts


@pytest.fixture
def setup(tmp_path, monkeypatch):
    client = make_client()
    storage = Storage(tmp_path / "unused.json", client=client, cache_seconds=60)
    monkeypatch.setattr(main, "storage", storage)
    return client, storage, TestClient(main.app)


def test_listing_vehicles_is_one_query(setup):
    client, _, api = setup
    counts = counting(client)
    assert len(api.get("/api/vehicles").json()) == 2
    assert counts == {("vehicles", "select"): 1}


def test_listing_routes_is_one_query_and_then_cached(setup):
    client, _, api = setup
    counts = counting(client)
    first = api.get("/api/routes").json()
    assert [route["id"] for route in first] == ["M", "7"]
    assert counts == {("routes", "select"): 1}
    counts.clear()
    assert api.get("/api/routes").json() == first
    assert counts == {}


def test_a_geometry_request_reads_nothing_twice(setup):
    client, _, api = setup
    counts = counting(client)
    assert api.get("/api/routes/M/geometry/outbound").json() == LINE
    assert counts == {("routes", "select"): 1, ("route_paths", "select"): 1}
    counts.clear()
    assert api.get("/api/routes/M/geometry/outbound").json() == LINE
    assert counts == {}


def test_unknown_route_and_missing_direction_keep_their_messages(setup):
    _, _, api = setup
    assert api.get("/api/routes/ZZ/geometry/outbound").json()["detail"] == "Route not found"
    assert api.get("/api/routes/M/geometry/inbound").json()["detail"] == "Route has no inbound geometry"


def test_a_burst_of_page_loads_costs_a_handful_of_queries(setup):
    client, _, api = setup
    counts = counting(client)
    for _ in range(10):
        api.get("/api/routes")
        api.get("/api/vehicles")
        for direction in ("outbound", "inbound"):
            api.get(f"/api/routes/M/geometry/{direction}")
    # routes and paths are cached; only the vehicle list is read each time
    assert counts[("vehicles", "select")] == 10
    assert counts[("routes", "select")] == 1
    assert counts[("route_paths", "select")] <= 2
    assert sum(counts.values()) <= 14


def test_a_position_update_reads_only_its_own_vehicle(setup):
    client, _, api = setup
    headers = bearer(DRIVER_ID, "M-01")
    body = {"latitude": 15.1, "longitude": 104.9}
    assert api.post("/api/vehicles/M-01/location", json=body, headers=headers).status_code == 200  # warms the caches
    counts = counting(client)
    assert api.post("/api/vehicles/M-01/location", json=body, headers=headers).status_code == 200
    assert counts[("vehicles", "select")] == 1
    assert counts[("vehicles", "update")] == 1
    assert counts[("routes", "select")] == 0
    assert counts[("route_paths", "select")] == 0
    assert counts[("accounts", "select")] == 0
    assert counts[("vehicle_locations", "insert")] == 1


def test_a_status_change_reads_only_its_own_vehicle(setup):
    client, _, api = setup
    headers = bearer(DRIVER_ID, "M-01")
    assert api.post("/api/vehicles/M-01/status", json={"status": "running"}, headers=headers).status_code == 200
    counts = counting(client)
    assert api.post("/api/vehicles/M-01/status", json={"status": "offline"}, headers=headers).status_code == 200
    assert counts[("vehicles", "select")] == 1
    assert counts[("routes", "select")] == 0


def test_unknown_vehicle_is_404_without_listing_everything(setup):
    client, _, api = setup
    counts = counting(client)
    headers = bearer(DRIVER_ID, "M-99")
    # the token names a vehicle the account does not have, so it is refused before any lookup of the vehicle
    assert api.post("/api/vehicles/M-99/location", json={"latitude": 15.1, "longitude": 104.9}, headers=headers).status_code == 403
    assert counts[("vehicles", "select")] <= 1


def test_the_cache_expires(tmp_path, monkeypatch):
    client = make_client()
    storage = Storage(tmp_path / "unused.json", client=client, cache_seconds=60)
    clock = [1000.0]
    monkeypatch.setattr("backend.storage.time.monotonic", lambda: clock[0])
    counts = counting(client)
    storage.list_routes()
    storage.list_routes()
    assert counts[("routes", "select")] == 1
    clock[0] += 61
    client.tables["routes"].append({"id": "3", "name": "Three", "label": "L3", "color": "#f0f"})
    assert [route["id"] for route in storage.list_routes()] == ["M", "7", "3"]
    assert counts[("routes", "select")] == 2


def test_without_a_cache_time_every_call_reads(tmp_path):
    client = make_client()
    storage = Storage(tmp_path / "unused.json", client=client)
    counts = counting(client)
    storage.list_routes()
    storage.list_routes()
    assert counts[("routes", "select")] == 2


def test_get_vehicle_and_get_route(setup):
    _, storage, _ = setup
    assert storage.get_vehicle("M-01")["route_id"] == "M"
    assert storage.get_vehicle("nope") is None
    assert storage.get_vehicle("bad\x00id") is None
    assert storage.get_route("7")["name"] == "Seven"
    assert storage.get_route("nope") is None


def test_the_sweeper_lists_vehicles_with_one_query(setup):
    import asyncio

    client, _, _ = setup
    counts = counting(client)
    assert asyncio.run(main.sweep_expired_vehicles()) == []
    assert counts == {("vehicles", "select"): 1}
