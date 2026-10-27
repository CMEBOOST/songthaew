import asyncio
import logging
from datetime import datetime, timedelta, timezone

import pytest
from fake_supabase import FakeBucket, FakeSupabase
from image_samples import png_bytes

from backend import main
from backend.storage import REPORT_IMAGE_BUCKET, Storage

NOW = datetime(2026, 10, 26, 12, 0, tzinfo=timezone.utc)


def days_ago(days):
    return (NOW - timedelta(days=days)).isoformat()


def report(report_id, status="new", created=None, closed=None):
    return {
        "id": report_id, "created_at": created or days_ago(200), "message": "m", "status": status,
        "closed_at": closed, "route_id": "", "page": "", "user_agent": "",
    }


# ---------- Supabase mode ----------

@pytest.fixture
def supabase(tmp_path):
    client = FakeSupabase({"routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}]})
    return Storage(tmp_path / "unused.json", client=client)


def seed_locations(storage, ages):
    storage.client.tables["vehicle_locations"] = [
        {"id": index, "vehicle_id": "M-01", "latitude": 15.0, "longitude": 104.8, "recorded_at": days_ago(age)}
        for index, age in enumerate(ages)
    ]


def test_purge_old_locations_deletes_only_rows_before_the_cutoff(supabase):
    seed_locations(supabase, [60, 45, 31, 29, 1, 0])
    assert supabase.purge_old_locations(days_ago(30)) == 3
    assert sorted(row["id"] for row in supabase.client.tables["vehicle_locations"]) == [3, 4, 5]


def test_purge_old_locations_works_in_batches(supabase):
    seed_locations(supabase, [90] * 7 + [1])
    assert supabase.purge_old_locations(days_ago(30), batch_size=2) == 7
    assert [row["id"] for row in supabase.client.tables["vehicle_locations"]] == [7]


def test_purge_old_locations_stops_after_max_batches(supabase):
    seed_locations(supabase, [90] * 10)
    assert supabase.purge_old_locations(days_ago(30), batch_size=2, max_batches=3) == 6
    assert len(supabase.client.tables["vehicle_locations"]) == 4


def test_purge_old_locations_with_nothing_old_deletes_nothing(supabase):
    seed_locations(supabase, [5, 1])
    assert supabase.purge_old_locations(days_ago(30)) == 0
    assert len(supabase.client.tables["vehicle_locations"]) == 2


def add_supabase_report(storage, report_id, status, closed):
    storage.add_report(report(report_id, "new"), [("png", png_bytes()), ("png", png_bytes())])
    if status == "closed":
        row = next(r for r in storage.client.tables["reports"] if r["id"] == report_id)
        row["status"], row["closed_at"] = "closed", closed


def test_purge_closed_reports_removes_rows_images_and_bucket_objects(supabase):
    add_supabase_report(supabase, "a" * 32, "closed", days_ago(120))
    add_supabase_report(supabase, "b" * 32, "closed", days_ago(10))
    add_supabase_report(supabase, "c" * 32, "new", None)
    assert supabase.purge_closed_reports(days_ago(90)) == 1
    assert sorted(r["id"] for r in supabase.client.tables["reports"]) == ["b" * 32, "c" * 32]
    assert {r["report_id"] for r in supabase.client.tables["report_images"]} == {"b" * 32, "c" * 32}
    assert sorted(supabase.client.storage.buckets[REPORT_IMAGE_BUCKET]) == [
        f"{'b' * 32}/0.png", f"{'b' * 32}/1.png", f"{'c' * 32}/0.png", f"{'c' * 32}/1.png",
    ]


def test_open_reports_are_never_purged_however_old(supabase):
    add_supabase_report(supabase, "d" * 32, "new", None)
    assert supabase.purge_closed_reports(days_ago(0)) == 0
    assert len(supabase.client.tables["reports"]) == 1


def test_report_is_kept_when_its_images_cannot_be_removed(supabase, monkeypatch):
    add_supabase_report(supabase, "e" * 32, "closed", days_ago(120))

    def broken_remove(self, paths):
        raise RuntimeError("storage down")

    monkeypatch.setattr(FakeBucket, "remove", broken_remove)
    assert supabase.purge_closed_reports(days_ago(90)) == 0
    assert len(supabase.client.tables["reports"]) == 1
    assert len(supabase.client.tables["report_images"]) == 2
    assert len(supabase.client.storage.buckets[REPORT_IMAGE_BUCKET]) == 2


def test_purge_closed_reports_respects_the_limit(supabase):
    for index in range(5):
        add_supabase_report(supabase, f"{index}" * 32, "closed", days_ago(120))
    assert supabase.purge_closed_reports(days_ago(90), limit=2) == 2
    assert len(supabase.client.tables["reports"]) == 3


# ---------- JSON mode ----------

@pytest.fixture
def json_storage(tmp_path):
    (tmp_path / "data.json").write_text('{"routes": [], "vehicles": [], "drivers": []}', encoding="utf-8")
    return Storage(tmp_path / "data.json", uploads_dir=tmp_path / "uploads")


def json_report(storage, report_id, closed):
    storage.add_report(report(report_id), [("png", png_bytes())])
    if closed:
        data = storage._read_json()
        item = next(r for r in data["reports"] if r["id"] == report_id)
        item["status"], item["closed_at"] = "closed", closed
        storage._write_json(data)


def test_json_purge_removes_old_closed_reports_and_their_files(json_storage, tmp_path):
    json_report(json_storage, "a" * 32, days_ago(120))
    json_report(json_storage, "b" * 32, days_ago(10))
    json_report(json_storage, "c" * 32, None)
    assert json_storage.purge_closed_reports(days_ago(90)) == 1
    assert sorted(r["id"] for r in json_storage._read_json()["reports"]) == ["b" * 32, "c" * 32]
    assert sorted(p.name for p in (tmp_path / "uploads").iterdir()) == ["b" * 32, "c" * 32]


def test_json_purge_with_nothing_to_do_does_not_rewrite_the_file(json_storage):
    json_report(json_storage, "a" * 32, days_ago(5))
    before = json_storage.data_file.read_bytes()
    assert json_storage.purge_closed_reports(days_ago(90)) == 0
    assert json_storage.data_file.read_bytes() == before


def test_json_mode_has_no_location_history_to_purge(json_storage):
    assert json_storage.purge_old_locations(days_ago(30)) == 0


# ---------- settings and the scheduled run ----------

def test_defaults_are_30_days_for_locations_and_90_for_closed_reports(monkeypatch):
    monkeypatch.delenv("LOCATION_RETENTION_DAYS", raising=False)
    monkeypatch.delenv("REPORT_RETENTION_DAYS", raising=False)
    assert main.retention_settings() == (30, 90)


def test_settings_can_be_changed_or_disabled(monkeypatch):
    monkeypatch.setenv("LOCATION_RETENTION_DAYS", "7")
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "0")
    assert main.retention_settings() == (7, 0)


def test_invalid_settings_fall_back_to_defaults_with_a_warning(monkeypatch, caplog):
    monkeypatch.setenv("LOCATION_RETENTION_DAYS", "soon")
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "-5")
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        assert main.retention_settings() == (30, 90)
    assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 2


def test_run_retention_uses_cutoffs_from_the_settings(monkeypatch):
    calls = {}

    def purge_locations(before):
        calls["locations"] = before
        return 4

    def purge_reports(before):
        calls["reports"] = before
        return 2

    monkeypatch.setenv("LOCATION_RETENTION_DAYS", "10")
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "20")
    monkeypatch.setattr(main.storage, "purge_old_locations", purge_locations)
    monkeypatch.setattr(main.storage, "purge_closed_reports", purge_reports)
    monkeypatch.setattr(main.storage, "purge_old_visits", lambda before: 0)
    monkeypatch.setenv("ADMIN_LOG_RETENTION_DAYS", "40")
    monkeypatch.setattr(main.storage, "purge_old_admin_log", lambda before: 5)
    result = asyncio.run(main.run_retention(now=NOW))
    assert result == {"locations": 4, "reports": 2, "visits": 0, "admin_log": 5}
    assert calls == {"locations": days_ago(10), "reports": days_ago(20)}


def test_run_retention_skips_disabled_parts(monkeypatch):
    monkeypatch.setenv("LOCATION_RETENTION_DAYS", "0")
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "0")
    monkeypatch.setenv("VISIT_RETENTION_DAYS", "0")
    monkeypatch.setenv("ADMIN_LOG_RETENTION_DAYS", "0")

    def fail(before):
        raise AssertionError("must not be called")

    monkeypatch.setattr(main.storage, "purge_old_locations", fail)
    monkeypatch.setattr(main.storage, "purge_closed_reports", fail)
    monkeypatch.setattr(main.storage, "purge_old_visits", fail)
    monkeypatch.setattr(main.storage, "purge_old_admin_log", fail)
    assert asyncio.run(main.run_retention(now=NOW)) == {"locations": 0, "reports": 0, "visits": 0, "admin_log": 0}


def test_a_failing_purge_does_not_stop_the_other_one(monkeypatch, caplog):
    monkeypatch.delenv("LOCATION_RETENTION_DAYS", raising=False)
    monkeypatch.delenv("REPORT_RETENTION_DAYS", raising=False)

    def broken(before):
        raise RuntimeError("database down")

    monkeypatch.setattr(main.storage, "purge_old_locations", broken)
    monkeypatch.setattr(main.storage, "purge_closed_reports", lambda before: 3)
    monkeypatch.setattr(main.storage, "purge_old_visits", lambda before: 0)
    monkeypatch.setattr(main.storage, "purge_old_admin_log", lambda before: 0)
    with caplog.at_level(logging.ERROR, logger="uvicorn.error"):
        assert asyncio.run(main.run_retention(now=NOW)) == {"locations": 0, "reports": 3, "visits": 0, "admin_log": 0}
    assert any(r.levelno == logging.ERROR for r in caplog.records)
