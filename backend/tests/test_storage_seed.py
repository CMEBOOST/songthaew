import json

import pytest
from fastapi import HTTPException

from backend.storage import Storage

SEED = {"routes": [], "vehicles": [{"id": "A-01"}], "drivers": []}


def make_seed(tmp_path):
    seed = tmp_path / "seed.json"
    seed.write_text(json.dumps(SEED, ensure_ascii=False, indent=2), encoding="utf-8")
    return seed


def test_first_read_copies_seed_to_runtime(tmp_path):
    seed = make_seed(tmp_path)
    runtime = tmp_path / "nested" / "runtime.json"
    assert not runtime.exists()

    data = Storage(runtime, seed).read()

    assert data == SEED
    assert runtime.exists()
    assert runtime.read_bytes() == seed.read_bytes()


def test_write_never_changes_seed(tmp_path):
    seed = make_seed(tmp_path)
    original = seed.read_bytes()
    runtime = tmp_path / "runtime.json"
    storage = Storage(runtime, seed)

    data = storage.read()
    data["vehicles"].append({"id": "A-02"})
    storage.write(data)

    assert seed.read_bytes() == original
    assert json.loads(runtime.read_text(encoding="utf-8"))["vehicles"][-1] == {"id": "A-02"}


def test_invalid_runtime_file_is_500(tmp_path):
    seed = make_seed(tmp_path)
    runtime = tmp_path / "runtime.json"
    runtime.write_text("{not json", encoding="utf-8")

    with pytest.raises(HTTPException) as error:
        Storage(runtime, seed).read()

    assert error.value.status_code == 500
    assert error.value.detail == "Backend data file is invalid"


def test_seed_routes_have_endpoint_names():
    from pathlib import Path

    seed_path = Path(__file__).resolve().parents[1] / "data" / "seed.json"
    routes = {r["id"]: r for r in json.loads(seed_path.read_text(encoding="utf-8"))["routes"]}
    assert routes["M"]["origin_name"] == "ขนส่งอุบลราชธานี"
    assert routes["M"]["destination_name"] == "มหาวิทยาลัยอุบลราชธานี"
    for rid in ("7", "3"):
        assert "origin_name" in routes[rid] and routes[rid]["origin_name"] is None
        assert "destination_name" in routes[rid] and routes[rid]["destination_name"] is None
