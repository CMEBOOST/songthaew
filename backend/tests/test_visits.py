from datetime import datetime, timedelta

import pytest

from backend.visits import is_bot, summarize, thai_day


def test_thai_day_midnight_boundary():
    assert thai_day(datetime.fromisoformat("2026-10-26T16:59:59+00:00")) == "2026-10-26"
    assert thai_day(datetime.fromisoformat("2026-10-26T17:00:00+00:00")) == "2026-10-27"


def test_thai_day_with_thai_offset_and_naive():
    assert thai_day(datetime.fromisoformat("2026-10-26T00:00:00+07:00")) == "2026-10-26"
    assert thai_day(datetime(2026, 10, 26, 17, 0)) == "2026-10-27"


@pytest.mark.parametrize("agent", [
    None, "", "Googlebot/2.1", "curl/8.0", "python-httpx/0.27", "HeadlessChrome/120",
    "Mozilla/5.0 (compatible; AhrefsBot/7.0)", "Wget/1.21", "python-requests/2.31", "Scrapy/2.0",
    "SomeCrawler/1", "spider-thing",
])
def test_is_bot_true(agent):
    assert is_bot(agent) is True


@pytest.mark.parametrize("agent", [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
])
def test_is_bot_false(agent):
    assert is_bot(agent) is False


def ago(today, n):
    return (datetime.fromisoformat(today) - timedelta(days=n)).strftime("%Y-%m-%d")


TODAY = "2026-10-26"


def fixture_days():
    return {
        TODAY: {"a": 1, "b": 3},
        ago(TODAY, 1): {"a": 1},
        ago(TODAY, 2): {"a": 1},
        ago(TODAY, 8): {"c": 1},
        ago(TODAY, 40): {"d": 5},
    }


def test_summarize_windows():
    result = summarize(fixture_days(), TODAY)
    assert result["today"] == {"visitors": 2, "visits": 4}
    assert result["last7"] == {"visitors": 2, "visits": 6}
    assert result["last30"]["visitors"] == 3
    assert result["last30"]["visits"] == 7


def test_summarize_daily_shape():
    daily = summarize(fixture_days(), TODAY)["daily"]
    assert len(daily) == 14
    assert daily[-1] == {"day": TODAY, "visitors": 2, "visits": 4}
    assert daily[0]["day"] == ago(TODAY, 13)
    assert {"day": ago(TODAY, 3), "visitors": 0, "visits": 0} in daily
    assert ago(TODAY, 14) not in [item["day"] for item in daily]


def test_summarize_window_edges():
    days = {ago(TODAY, 6): {"x": 1}, ago(TODAY, 7): {"y": 1}, ago(TODAY, 29): {"z": 1}, ago(TODAY, 30): {"w": 1}}
    result = summarize(days, TODAY)
    assert result["last7"]["visitors"] == 1
    assert result["last30"]["visitors"] == 3


def test_summarize_day_14_days_ago_only_in_last30():
    result = summarize({ago(TODAY, 14): {"q": 2}}, TODAY)
    assert all(item["visits"] == 0 for item in result["daily"])
    assert result["last30"] == {"visitors": 1, "visits": 2}


def test_summarize_empty():
    result = summarize({}, TODAY)
    zero = {"visitors": 0, "visits": 0}
    assert result["today"] == result["last7"] == result["last30"] == zero
    assert len(result["daily"]) == 14


def test_summarize_month_and_year_boundaries():
    daily = summarize({}, "2026-03-02")["daily"]
    days = [item["day"] for item in daily]
    assert days[-1] == "2026-03-02"
    assert days[-2] == "2026-03-01"
    assert days[-3] == "2026-02-28"
    assert summarize({}, "2026-01-03")["daily"][0]["day"] == "2025-12-21"


def test_summarize_ignores_bad_counts():
    day = {"good": 2, "s": "x", "n": None, "t": True, "neg": -3, "zero": 0, "f": 2.5}
    result = summarize({TODAY: day}, TODAY)
    assert result["today"] == {"visitors": 1, "visits": 2}
    assert result["daily"][-1] == {"day": TODAY, "visitors": 1, "visits": 2}


@pytest.mark.parametrize("bad", [[1, 2], None, "oops", 5])
def test_summarize_ignores_non_dict_days(bad):
    result = summarize({TODAY: bad, ago(TODAY, 1): {"a": 1}}, TODAY)
    assert result["today"] == {"visitors": 0, "visits": 0}
    assert result["last7"] == {"visitors": 1, "visits": 1}


def test_summarize_does_not_mutate_input():
    import copy
    days = fixture_days()
    days[ago(TODAY, 3)] = {"x": "bad", "y": None}
    snapshot = copy.deepcopy(days)
    summarize(days, TODAY)
    assert days == snapshot
