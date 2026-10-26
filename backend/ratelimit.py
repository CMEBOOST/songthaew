from __future__ import annotations

import time
from collections import deque

from fastapi import HTTPException, Request


class AttemptLimiter:
    """In-memory sliding window; counts are per process and reset on restart."""

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self.hits: dict[str, deque[float]] = {}

    def _recent(self, key: str) -> deque[float]:
        hits = self.hits.get(key)
        if hits is None:
            return deque()
        cutoff = time.monotonic() - self.window
        while hits and hits[0] <= cutoff:
            hits.popleft()
        if not hits:
            del self.hits[key]
        return hits

    def retry_after(self, key: str) -> int:
        hits = self._recent(key)
        if len(hits) < self.limit:
            return 0
        return max(1, int(hits[0] + self.window - time.monotonic()) + 1)

    def record(self, key: str) -> None:
        if len(self.hits) > 5000:
            for stale in list(self.hits):
                self._recent(stale)
        self.hits.setdefault(key, deque()).append(time.monotonic())

    def reset(self, key: str) -> None:
        self.hits.pop(key, None)


# Failed logins only: a PIN has at most a million values, so cap guesses per account and per address.
login_failures_by_user = AttemptLimiter(limit=5, window_seconds=300)
login_failures_by_ip = AttemptLimiter(limit=20, window_seconds=300)
registrations_by_ip = AttemptLimiter(limit=10, window_seconds=600)
reports_by_ip = AttemptLimiter(limit=5, window_seconds=600)
visits_by_ip = AttemptLimiter(limit=120, window_seconds=3600)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def reject_if_limited(retry_after: int) -> None:
    if retry_after:
        raise HTTPException(
            status_code=429,
            detail=f"พยายามมากเกินไป กรุณาลองใหม่ใน {retry_after} วินาที",
            headers={"Retry-After": str(retry_after)},
        )
