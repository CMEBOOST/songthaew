from datetime import datetime, timedelta, timezone

import pytest
from test_admin_drivers_api import admin, api, driver_headers  # noqa: F401  (fixtures shared with the driver admin tests)

from backend import main

URL = "/api/admin/log"


def test_log_requires_an_admin(api):
    assert api.get(URL).status_code == 401
    assert api.get(URL, headers=driver_headers(api)).status_code == 403


def test_log_lists_newest_first_and_clamps_limit(api, admin):
    for index in range(55):
        main.storage.append_admin_log("ghost", f"action-{index:02d}", f"user{index}", {"n": index})
    entries = api.get(URL, headers=admin).json()
    assert len(entries) == 20  # default
    assert [e["action"] for e in entries[:3]] == ["action-54", "action-53", "action-52"]
    assert set(entries[0]) == {"at", "admin", "action", "target", "detail"}
    assert entries[0]["detail"] == {"n": 54} and entries[0]["target"] == "user54"
    assert len(api.get(URL, params={"limit": 5}, headers=admin).json()) == 5
    assert len(api.get(URL, params={"limit": 500}, headers=admin).json()) == 50
    for low in (0, -3):
        response = api.get(URL, params={"limit": low}, headers=admin)
        assert response.status_code == 200 and len(response.json()) == 1


def test_log_shows_the_admin_username(api, admin):
    entry = main.storage.list_admin_log(1)
    assert entry == []
    boss_id = "admin-default" if main.storage.client is None else "00000000-0000-4000-8000-0000000000a1"
    main.storage.append_admin_log(boss_id, "driver.approve", "alice")
    [item] = api.get(URL, headers=admin).json()
    assert item["admin"] in {"admin", "boss"} and item["action"] == "driver.approve"


def aware_old(days):
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()


def seed_old_and_fresh(api):
    storage = main.storage
    storage.append_admin_log("ghost", "old", "t")
    storage.append_admin_log("ghost", "fresh", "t")
    old = aware_old(400)
    if storage.client is None:
        data = storage._read_json()
        data["admin_log"][0]["at"] = old
        storage._write_json(data)
    else:
        storage.client.tables["admin_log"][0]["at"] = old


def test_run_retention_purges_old_admin_log(api, monkeypatch):
    import asyncio

    monkeypatch.delenv("ADMIN_LOG_RETENTION_DAYS", raising=False)
    seed_old_and_fresh(api)
    result = asyncio.run(main.run_retention())
    assert result["admin_log"] == 1
    assert [e["action"] for e in main.storage.list_admin_log(10)] == ["fresh"]


def test_admin_log_retention_zero_keeps_everything(api, monkeypatch):
    import asyncio

    monkeypatch.setenv("ADMIN_LOG_RETENTION_DAYS", "0")
    seed_old_and_fresh(api)
    assert asyncio.run(main.run_retention())["admin_log"] == 0
    assert len(main.storage.list_admin_log(10)) == 2


@pytest.mark.parametrize("raw,expected", [(None, 365), ("", 365), ("0", 0), ("30", 30), ("junk", 365), ("-4", 365)])
def test_admin_log_retention_days_setting(monkeypatch, raw, expected):
    if raw is None:
        monkeypatch.delenv("ADMIN_LOG_RETENTION_DAYS", raising=False)
    else:
        monkeypatch.setenv("ADMIN_LOG_RETENTION_DAYS", raw)
    assert main.admin_log_retention_days() == expected
