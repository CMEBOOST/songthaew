import asyncio
import logging
import re
from datetime import datetime, timedelta, timezone

import pytest

from backend import main
from backend.visits import thai_day

VID = "123e4567-e89b-12d3-a456-426614174000"


def today():
    return thai_day(datetime.now(timezone.utc))


def stored(client_storage, day=None):
    return client_storage._read_json().get("visits", {}).get(day or today(), {})


def admin_headers():
    return {"Authorization": f"Bearer {main.create_access_token('admin-default', None, role='admin')}"}


def test_valid_id_is_recorded_with_204_and_no_body(client):
    response = client.post("/api/visits", json={"visitor_id": VID})
    assert response.status_code == 204
    assert response.content == b""
    assert sum(stored(main.storage).values()) == 1


def test_same_id_twice_counts_two(client):
    client.post("/api/visits", json={"visitor_id": VID})
    client.post("/api/visits", json={"visitor_id": VID})
    assert stored(main.storage) == {VID: 2}


def test_uppercase_id_is_stored_lowercase(client):
    client.post("/api/visits", json={"visitor_id": VID.upper()})
    assert list(stored(main.storage)) == [VID]


@pytest.mark.parametrize(
    "bad",
    ["x", "", "1" * 36, "123e4567e89b12d3a456426614174000", "'; DROP TABLE visits;--", VID + "0", 5],
)
def test_malformed_ids_are_rejected_and_not_stored(client, bad):
    response = client.post("/api/visits", json={"visitor_id": bad})
    assert response.status_code == 422
    assert stored(main.storage) == {}


def test_missing_body_is_rejected(client):
    assert client.post("/api/visits", json={}).status_code == 422


def test_bot_user_agent_gets_204_and_is_not_stored(client):
    response = client.post("/api/visits", json={"visitor_id": VID}, headers={"User-Agent": "Googlebot/2.1"})
    assert response.status_code == 204
    assert stored(main.storage) == {}


def test_missing_user_agent_is_a_bot(client):
    response = client.post("/api/visits", json={"visitor_id": VID}, headers={"User-Agent": ""})
    assert response.status_code == 204
    assert stored(main.storage) == {}


def test_121st_request_from_one_ip_is_rate_limited(client):
    for _ in range(120):
        assert client.post("/api/visits", json={"visitor_id": VID}).status_code == 204
    response = client.post("/api/visits", json={"visitor_id": VID})
    assert response.status_code == 429
    assert int(response.headers["Retry-After"]) >= 1
    assert stored(main.storage) == {VID: 120}


def test_rate_limited_requests_are_not_counted_even_from_bots(client):
    for _ in range(120):
        client.post("/api/visits", json={"visitor_id": VID}, headers={"User-Agent": "curl/8"})
    assert client.post("/api/visits", json={"visitor_id": VID}).status_code == 429


def test_responses_never_carry_numbers(client):
    client.post("/api/visits", json={"visitor_id": VID})
    for response in (
        client.post("/api/visits", json={"visitor_id": VID}),
        client.post("/api/visits", json={"visitor_id": VID}, headers={"User-Agent": "bot"}),
    ):
        assert response.content == b""
        assert not re.search(r"\d", response.text)
    assert client.get("/api/visits").status_code in (404, 405)


def test_storage_failure_answers_503(client, monkeypatch, caplog):
    def broken(day, visitor_id):
        raise RuntimeError("database down")

    monkeypatch.setattr(main.storage, "record_visit", broken)
    with caplog.at_level(logging.ERROR, logger="uvicorn.error"):
        response = client.post("/api/visits", json={"visitor_id": VID})
    assert response.status_code == 503
    assert "database down" not in response.text
    assert any(r.levelno == logging.ERROR for r in caplog.records)


def test_admin_summary_requires_a_token(client):
    assert client.get("/api/admin/visits").status_code == 401


def test_admin_summary_forbidden_for_a_driver(client, token):
    assert client.get("/api/admin/visits", headers=token()).status_code == 403


def test_admin_summary_shows_the_counts(client):
    client.post("/api/visits", json={"visitor_id": VID})
    client.post("/api/visits", json={"visitor_id": "123e4567-e89b-12d3-a456-426614174001"})
    response = client.get("/api/admin/visits", headers=admin_headers())
    assert response.status_code == 200
    body = response.json()
    assert body["today"]["visitors"] == 2
    assert len(body["daily"]) == 14
    assert set(body) == {"today", "last7", "last30", "daily"}


# ---------- retention ----------

def test_visit_retention_default_is_180(monkeypatch):
    monkeypatch.delenv("VISIT_RETENTION_DAYS", raising=False)
    assert main.visit_retention_days() == 180


def test_visit_retention_zero_disables(monkeypatch):
    monkeypatch.setenv("VISIT_RETENTION_DAYS", "0")
    assert main.visit_retention_days() == 0


def test_visit_retention_invalid_warns_and_falls_back(monkeypatch, caplog):
    monkeypatch.setenv("VISIT_RETENTION_DAYS", "soon")
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        assert main.visit_retention_days() == 180
    assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 1


NOW = datetime(2026, 10, 26, 12, 0, tzinfo=timezone.utc)


def test_run_retention_removes_only_old_visit_rows(client, monkeypatch):
    monkeypatch.setenv("VISIT_RETENTION_DAYS", "30")
    for age, vid in ((60, "a"), (31, "b"), (29, "c"), (0, "d")):
        main.storage.record_visit(thai_day(NOW - timedelta(days=age)), vid * 8 + VID[8:])
    result = asyncio.run(main.run_retention(now=NOW))
    assert result["visits"] == 2
    remaining = set(main.storage._read_json()["visits"])
    assert remaining == {thai_day(NOW - timedelta(days=29)), thai_day(NOW)}


def test_run_retention_skips_visits_when_disabled(client, monkeypatch):
    monkeypatch.setenv("VISIT_RETENTION_DAYS", "0")

    def fail(before):
        raise AssertionError("must not be called")

    monkeypatch.setattr(main.storage, "purge_old_visits", fail)
    assert asyncio.run(main.run_retention(now=NOW))["visits"] == 0


def test_failing_visit_purge_does_not_stop_the_other_cleanup(client, monkeypatch, caplog):
    monkeypatch.delenv("LOCATION_RETENTION_DAYS", raising=False)
    monkeypatch.delenv("REPORT_RETENTION_DAYS", raising=False)
    monkeypatch.delenv("VISIT_RETENTION_DAYS", raising=False)

    def broken(before):
        raise RuntimeError("database down")

    monkeypatch.setattr(main.storage, "purge_old_visits", broken)
    monkeypatch.setattr(main.storage, "purge_old_locations", lambda before: 4)
    monkeypatch.setattr(main.storage, "purge_closed_reports", lambda before: 3)
    with caplog.at_level(logging.ERROR, logger="uvicorn.error"):
        result = asyncio.run(main.run_retention(now=NOW))
    assert result == {"locations": 4, "reports": 3, "visits": 0, "admin_log": 0}
    assert any(r.levelno == logging.ERROR for r in caplog.records)
