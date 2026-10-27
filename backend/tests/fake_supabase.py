"""In-memory stand-in for the supabase-py client, used by tests only."""
from __future__ import annotations

import copy
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

ID_TABLES = {"accounts", "trips", "reports"}


class FakeAPIError(Exception):
    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


class FakeResult:
    def __init__(self, data: list[dict[str, Any]], count: int | None = None) -> None:
        self.data = data
        self.count = count


def reject_nul(value: Any) -> None:
    """Postgres cannot store or compare a NUL byte in text; mimic its error."""
    if isinstance(value, str) and "\x00" in value:
        raise FakeAPIError("unsupported Unicode escape sequence", "22P05")
    if isinstance(value, dict):
        for item in value.values():
            reject_nul(item)
    if isinstance(value, list):
        for item in value:
            reject_nul(item)


class FakeQuery:
    def __init__(self, client: "FakeSupabase", name: str) -> None:
        self.client = client
        self.name = name
        self.action = "select"
        self.payload: Any = None
        self.on_conflict: str | None = None
        self.filters: list[Callable[[dict], bool]] = []
        self.ordering: tuple[str, bool] | None = None
        self.max_rows: int | None = None
        self.columns: list[str] | None = None
        self.count_requested = False
        self.returning = "representation"

    def select(self, columns: str = "*") -> "FakeQuery":
        self.action = "select"
        names = [name.strip() for name in columns.split(",")]
        self.columns = None if names == ["*"] else names
        return self

    def insert(self, rows: Any) -> "FakeQuery":
        reject_nul(rows)
        self.action, self.payload = "insert", rows
        return self

    def update(self, values: dict) -> "FakeQuery":
        reject_nul(values)
        self.action, self.payload = "update", values
        return self

    def upsert(self, rows: Any, on_conflict: str | None = None) -> "FakeQuery":
        self.action, self.payload, self.on_conflict = "upsert", rows, on_conflict
        return self

    def delete(self, *, count: Any = None, returning: Any = None) -> "FakeQuery":
        self.action = "delete"
        self.count_requested = count is not None
        self.returning = str(getattr(returning, "value", returning)) if returning is not None else "representation"
        self.client.delete_calls.append({"table": self.name, "returning": self.returning, "count": count})
        return self

    def eq(self, column: str, value: Any) -> "FakeQuery":
        reject_nul(value)
        self.filters.append(lambda row: row.get(column) == value)
        return self

    def ilike(self, column: str, pattern: str) -> "FakeQuery":
        reject_nul(pattern)
        # SQL LIKE semantics: % and _ are wildcards, backslash escapes the next character.
        regex, chars = "", iter(str(pattern))
        for char in chars:
            if char == "\\":
                regex += re.escape(next(chars, "\\"))
            elif char == "%":
                regex += ".*"
            elif char == "_":
                regex += "."
            else:
                regex += re.escape(char)
        compiled = re.compile(regex, re.IGNORECASE | re.DOTALL)
        self.filters.append(lambda row: compiled.fullmatch(str(row.get(column) or "")) is not None)
        return self

    def lt(self, column: str, value: Any) -> "FakeQuery":
        self.filters.append(lambda row: row.get(column) is not None and row.get(column) < value)
        return self

    def in_(self, column: str, values: list) -> "FakeQuery":
        allowed = list(values)
        self.filters.append(lambda row: row.get(column) in allowed)
        return self

    def is_(self, column: str, value: str) -> "FakeQuery":
        if value == "null":
            self.filters.append(lambda row: row.get(column) is None)
        else:
            self.filters.append(lambda row: row.get(column) == value)
        return self

    def order(self, column: str, desc: bool = False) -> "FakeQuery":
        self.ordering = (column, desc)
        return self

    def limit(self, count: int) -> "FakeQuery":
        self.max_rows = count
        return self

    def _matching(self) -> list[dict]:
        return [row for row in self.client.tables.setdefault(self.name, []) if all(f(row) for f in self.filters)]

    def _check_unique(self, candidate: dict, ignore: dict | None = None) -> None:
        for key in self.client.unique.get(self.name, []):
            value = key(candidate)
            if value is None:
                continue
            for row in self.client.tables.setdefault(self.name, []):
                if row is not ignore and key(row) == value:
                    raise FakeAPIError(f"duplicate key value violates unique constraint on {self.name}", "23505")

    def _prepare(self, row: dict) -> dict:
        new = copy.deepcopy(row)
        if self.name in ID_TABLES and not new.get("id"):
            new["id"] = str(uuid.uuid4())
        new.setdefault("created_at", datetime.now(timezone.utc).isoformat())
        if self.name == "accounts":
            new.setdefault("role", "driver")  # the column default; status deliberately has none so callers must send it
        if self.name == "vehicles":
            new.setdefault("disabled", False)  # column defaults of migration 005
            new.setdefault("disabled_at", None)
        return new

    def execute(self) -> FakeResult:
        rows = self.client.tables.setdefault(self.name, [])
        if self.action == "select":
            result = [copy.deepcopy(row) for row in self._matching()]
            if self.ordering:
                column, desc = self.ordering
                result.sort(key=lambda row: (row.get(column) is None, row.get(column)), reverse=desc)
            if self.max_rows is not None:
                result = result[: self.max_rows]
            if self.columns is not None:
                result = [{name: row.get(name) for name in self.columns} for row in result]
            return FakeResult(result)
        if self.action in ("insert", "upsert"):
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            stored: list[dict] = []
            for item in items:
                new = self._prepare(item)
                existing = None
                if self.action == "upsert":
                    keys = [k.strip() for k in (self.on_conflict or "id").split(",")]
                    existing = next((row for row in rows if all(row.get(k) == new.get(k) for k in keys)), None)
                if existing is not None:
                    candidate = {**existing, **item}
                    self._check_unique(candidate, ignore=existing)
                    existing.update(copy.deepcopy(item))
                    stored.append(copy.deepcopy(existing))
                else:
                    self._check_unique(new)
                    rows.append(new)
                    stored.append(copy.deepcopy(new))
            return FakeResult(stored)
        if self.action == "update":
            changed = []
            for row in self._matching():
                self._check_unique({**row, **self.payload}, ignore=row)
                row.update(copy.deepcopy(self.payload))
                changed.append(copy.deepcopy(row))
            return FakeResult(changed)
        if self.action == "delete":
            doomed = self._matching()
            self.client.tables[self.name] = [row for row in rows if not any(row is d for d in doomed)]
            if self.returning == "minimal":
                return FakeResult([], count=len(doomed) if self.count_requested else None)
            return FakeResult([copy.deepcopy(row) for row in doomed], count=len(doomed) if self.count_requested else None)
        raise ValueError(self.action)


class FakeBucket:
    def __init__(self, files: dict[str, bytes]) -> None:
        self.files = files

    def upload(self, path: str, content: bytes, file_options: dict | None = None) -> None:
        self.files[path] = content

    def remove(self, paths: list[str]) -> list[dict]:
        return [{"name": path} for path in paths if self.files.pop(path, None) is not None]

    def download(self, path: str) -> bytes:
        if path not in self.files:
            raise FakeAPIError("Object not found", "404")
        return self.files[path]


class FakeStorage:
    def __init__(self) -> None:
        self.buckets: dict[str, dict[str, bytes]] = {}

    def from_(self, bucket: str) -> FakeBucket:
        return FakeBucket(self.buckets.setdefault(bucket, {}))


class FakeRpc:
    def __init__(self, run: Callable[[], Any]) -> None:
        self.run = run

    def execute(self) -> FakeResult:
        return FakeResult(self.run())


class FakeSupabase:
    def __init__(
        self,
        tables: dict[str, list[dict]] | None = None,
        unique: dict[str, list[Callable[[dict], Any]]] | None = None,
    ) -> None:
        self.tables: dict[str, list[dict]] = copy.deepcopy(tables) if tables else {}
        self.unique = unique or {}
        self.storage = FakeStorage()
        self.delete_calls: list[dict] = []

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self, name)

    def rpc(self, name: str, params: dict) -> FakeRpc:
        required = {"record_visit": ("p_day", "p_visitor"), "visit_summary": ("p_today",)}
        if name in required:
            missing = [key for key in required[name] if key not in params]
            if missing:
                raise FakeAPIError(f"missing parameters {missing} for {name}", "400")
        if name == "record_visit":
            return FakeRpc(lambda: self._record_visit(params["p_day"], params["p_visitor"]))
        if name == "visit_summary":
            return FakeRpc(lambda: self._visit_summary(params["p_today"]))
        raise FakeAPIError(f"function {name} not found", "404")

    def _record_visit(self, day: str, visitor: str) -> None:
        rows = self.tables.setdefault("daily_visitors", [])
        existing = next((r for r in rows if r["day"] == day and r["visitor_id"] == visitor), None)
        if existing is not None:
            existing["visits"] += 1
        else:
            rows.append({"day": day, "visitor_id": visitor, "visits": 1,
                         "first_seen": datetime.now(timezone.utc).isoformat()})
        return None

    def _visit_summary(self, today: str) -> dict:
        from backend.visits import summarize

        days: dict[str, dict[str, int]] = {}
        for row in self.tables.get("daily_visitors", []):
            days.setdefault(row["day"], {})[row["visitor_id"]] = row["visits"]
        return summarize(days, today)
