import threading

import pytest

from backend.storage import Storage


@pytest.fixture
def storage(tmp_path):
    (tmp_path / "data.json").write_text('{"routes": [], "vehicles": [], "drivers": []}', encoding="utf-8")
    return Storage(tmp_path / "data.json", uploads_dir=tmp_path / "uploads")


def test_record_visit_increments(storage):
    storage.record_visit("2026-10-26", "v1")
    storage.record_visit("2026-10-26", "v1")
    assert storage._read_json()["visits"] == {"2026-10-26": {"v1": 2}}


def test_two_visitors_two_entries(storage):
    storage.record_visit("2026-10-26", "v1")
    storage.record_visit("2026-10-26", "v2")
    assert storage._read_json()["visits"]["2026-10-26"] == {"v1": 1, "v2": 1}


def test_visit_summary(storage):
    storage.record_visit("2026-10-26", "v1")
    storage.record_visit("2026-10-26", "v1")
    storage.record_visit("2026-10-25", "v1")
    summary = storage.visit_summary("2026-10-26")
    assert summary["today"] == {"visitors": 1, "visits": 2}
    assert summary["last7"] == {"visitors": 1, "visits": 3}


def test_summary_without_visits_key(storage):
    assert storage.visit_summary("2026-10-26")["last30"] == {"visitors": 0, "visits": 0}


def test_purge_old_visits(storage):
    storage.record_visit("2026-10-18", "v1")
    storage.record_visit("2026-10-19", "v1")
    storage.record_visit("2026-10-19", "v2")
    storage.record_visit("2026-10-20", "v1")
    assert storage.purge_old_visits("2026-10-20") == 3
    assert list(storage._read_json()["visits"]) == ["2026-10-20"]


def test_purge_nothing_leaves_file_unchanged(storage):
    storage.record_visit("2026-10-25", "v1")
    before = storage.data_file.read_bytes()
    assert storage.purge_old_visits("2026-10-20") == 0
    assert storage.data_file.read_bytes() == before


def test_concurrent_records_do_not_lose_counts(storage):
    def work():
        for _ in range(50):
            storage.record_visit("2026-10-26", "v1")

    threads = [threading.Thread(target=work) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert storage._read_json()["visits"]["2026-10-26"]["v1"] == 400
