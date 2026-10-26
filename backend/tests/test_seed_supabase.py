import json

from fake_supabase import FakeSupabase

from backend.seed_supabase import SEED_FILE, seed_supabase


def make_client(tables=None):
    return FakeSupabase(tables or {})


def counts(client):
    return {name: len(rows) for name, rows in client.tables.items()}


def test_seed_inserts_routes_paths_and_vehicles():
    client = make_client()
    assert seed_supabase(client) == {"routes": 3, "route_paths": 5, "vehicles": 6}
    assert len(client.tables["routes"]) == 3
    assert len(client.tables["route_paths"]) == 5
    assert len(client.tables["vehicles"]) == 6
    assert all(isinstance(row["geojson"], dict) for row in client.tables["route_paths"])


def test_seed_is_idempotent():
    client = make_client()
    seed_supabase(client)
    first = counts(client)
    assert seed_supabase(client) == {"routes": 3, "route_paths": 5, "vehicles": 6}
    assert counts(client) == first


def test_seed_does_not_touch_accounts():
    account = {"id": "a1", "username": "bob", "pin_hash": "x", "role": "driver"}
    client = make_client({"accounts": [account]})
    seed_supabase(client)
    assert client.tables["accounts"] == [account]
    for name in ("trips", "vehicle_locations", "reports"):
        assert not client.tables.get(name)


def test_vehicles_seeded_offline_without_location():
    client = make_client()
    seed_supabase(client)
    for row in client.tables["vehicles"]:
        assert row["status"] == "offline"
        assert "current_latitude" not in row and "current_longitude" not in row
        assert "account_id" not in row


def test_reseed_does_not_clobber_existing_vehicle():
    client = make_client()
    seed_supabase(client)
    vehicle = client.tables["vehicles"][0]
    vehicle.update(
        account_id="acc-1", status="running", current_latitude=15.2, current_longitude=104.8,
        last_seen_at="2026-01-01T00:00:00+00:00",
    )
    snapshot = dict(vehicle)
    seed_supabase(client)
    assert client.tables["vehicles"][0] == snapshot
    assert len(client.tables["vehicles"]) == 6


def test_missing_geometry_file_skips_that_path(tmp_path):
    seed = {
        "routes": [
            {"id": "X", "name": "n", "label": "l", "color": "#000",
             "outbound_file": "nope/missing.geojson", "inbound_file": None},
        ],
        "vehicles": [{"id": "X-01", "route_id": "X", "direction": "outbound"}],
    }
    seed_file = tmp_path / "seed.json"
    seed_file.write_text(json.dumps(seed), encoding="utf-8")
    client = make_client()
    assert seed_supabase(client, seed_file) == {"routes": 1, "route_paths": 0, "vehicles": 1}
    assert not client.tables.get("route_paths")


def test_main_reads_credentials_from_dotenv(monkeypatch, capsys):
    from backend import seed_supabase as module

    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)

    def fake_load_dotenv(path):
        monkeypatch.setenv("SUPABASE_URL", "https://example.test")
        monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-key")

    client = make_client()
    monkeypatch.setattr(module, "load_dotenv", fake_load_dotenv)
    monkeypatch.setattr("supabase.create_client", lambda url, key: client)
    assert module.main() == 0
    assert "routes=3" in capsys.readouterr().out
    assert len(client.tables["vehicles"]) == 6


def test_main_fails_clearly_without_credentials(monkeypatch, capsys):
    from backend import seed_supabase as module

    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.setattr(module, "load_dotenv", lambda path: None)
    assert module.main() == 1
    assert "must be set" in capsys.readouterr().err
