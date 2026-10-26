from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

THAI_UTC_OFFSET = timedelta(hours=7)
BOT_MARKERS = ("bot", "crawl", "spider", "headless", "curl", "wget", "python-requests", "httpx", "scrapy")
DAILY_DAYS = 14
WEEK_DAYS = 7
MONTH_DAYS = 30


def thai_day(moment: datetime) -> str:
    """ISO date of `moment` on the Thai calendar (fixed UTC+7); a naive datetime is treated as UTC."""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return (moment.astimezone(timezone.utc) + THAI_UTC_OFFSET).date().isoformat()


def is_bot(user_agent: str | None) -> bool:
    if not user_agent or not user_agent.strip():
        return True
    lowered = user_agent.lower()
    return any(marker in lowered for marker in BOT_MARKERS)


def summarize(days: dict[str, dict[str, int]], today: str) -> dict:
    """Visitor/visit totals for today, the last 7 and 30 days, plus the last 14 days one by one (oldest first)."""
    end = date.fromisoformat(today)
    window = [(end - timedelta(days=offset)).isoformat() for offset in range(MONTH_DAYS)]  # newest first

    def total(count: int) -> dict[str, int]:
        visitors: set[str] = set()
        visits = 0
        for day in window[:count]:
            for visitor_id, number in days.get(day, {}).items():
                visitors.add(visitor_id)
                visits += number
        return {"visitors": len(visitors), "visits": visits}

    daily = []
    for day in reversed(window[:DAILY_DAYS]):
        entry = days.get(day, {})
        daily.append({"day": day, "visitors": len(entry), "visits": sum(entry.values())})
    return {"today": total(1), "last7": total(WEEK_DAYS), "last30": total(MONTH_DAYS), "daily": daily}
