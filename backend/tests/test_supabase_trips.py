from fake_supabase import FakeResult, FakeSupabase

from backend.storage import Storage

RUNNING_ONLY = lambda row: row["vehicle_id"] if row.get("status") == "running" else None


def make_storage(tmp_path, trips=None):
    client = FakeSupabase({"trips": trips or []}, unique={"trips": [RUNNING_ONLY]})
    return Storage(tmp_path / "unused.json", client=client)


def test_start_trip_creates_running_trip(tmp_path):
    storage = make_storage(tmp_path)
    trip_id = storage.start_trip("M-01", "acc-1")
    rows = storage.client.tables["trips"]
    assert len(rows) == 1
    assert rows[0]["id"] == trip_id
    assert rows[0]["status"] == "running"
    assert storage.active_trip("M-01", "acc-1") == trip_id


def test_start_trip_is_idempotent(tmp_path):
    storage = make_storage(tmp_path)
    first = storage.start_trip("M-01", "acc-1")
    second = storage.start_trip("M-01", "acc-1")
    assert first == second
    assert len(storage.client.tables["trips"]) == 1


def test_start_trip_race_returns_existing_trip(tmp_path):
    """Another request opens the trip between our select and our insert."""
    storage = make_storage(
        tmp_path,
        [{"id": "winner", "vehicle_id": "M-01", "account_id": "acc-2", "status": "running"}],
    )
    client = storage.client
    original_table = client.table
    state = {"hidden": False}

    def table(name):
        query = original_table(name)
        if name == "trips":
            real_execute = query.execute

            def execute():
                if query.action == "select" and not state["hidden"]:
                    state["hidden"] = True
                    return FakeResult([])
                return real_execute()

            query.execute = execute
        return query

    client.table = table
    assert storage.start_trip("M-01", "acc-1") == "winner"
    assert len(client.tables["trips"]) == 1


def test_stop_trips_closes_only_that_account_trip(tmp_path):
    storage = make_storage(
        tmp_path,
        [
            {"id": "a", "vehicle_id": "M-01", "account_id": "acc-1", "status": "running"},
            {"id": "b", "vehicle_id": "M-02", "account_id": "acc-2", "status": "running"},
        ],
    )
    storage.stop_trips("M-01", "acc-1")
    by_id = {row["id"]: row for row in storage.client.tables["trips"]}
    assert by_id["a"]["status"] == "stopped" and by_id["a"]["stopped_at"]
    assert by_id["b"]["status"] == "running"
    storage.stop_trips("M-02", "acc-1")  # wrong account: untouched
    assert by_id["b"]["status"] == "running"


def test_stop_vehicle_trips_closes_any(tmp_path):
    storage = make_storage(
        tmp_path,
        [{"id": "a", "vehicle_id": "M-01", "account_id": "acc-9", "status": "running"}],
    )
    storage.stop_vehicle_trips("M-01")
    assert storage.client.tables["trips"][0]["status"] == "stopped"


def test_record_location_stores_trip_id_and_coordinates(tmp_path):
    storage = make_storage(tmp_path)
    storage.record_location("M-01", {"latitude": 15.2, "longitude": 104.8, "accuracy": 5}, "trip-1")
    row = storage.client.tables["vehicle_locations"][0]
    assert row["vehicle_id"] == "M-01"
    assert row["trip_id"] == "trip-1"
    assert (row["latitude"], row["longitude"], row["accuracy"]) == (15.2, 104.8, 5)


def test_trip_rows_use_account_id_column(tmp_path):
    storage = make_storage(tmp_path)
    storage.start_trip("M-01", "acc-1")
    row = storage.client.tables["trips"][0]
    assert row["account_id"] == "acc-1"
    assert "driver_id" not in row
