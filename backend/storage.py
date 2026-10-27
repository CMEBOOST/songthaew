from __future__ import annotations

import json
import logging
import os
import re
import shutil
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException
from postgrest.types import CountMethod, ReturnMethod

from backend.geometry import route_geojson_path
from backend.reports import IMAGE_CONTENT_TYPES
from backend.visits import summarize

try:
    from supabase import Client, create_client
except ImportError:  # Supabase remains optional until the migration is enabled.
    Client = Any  # type: ignore[assignment,misc]
    create_client = None

logger = logging.getLogger(__name__)

REPORT_IMAGE_BUCKET = "report-images"
REPORT_ID_PATTERN = re.compile(r"[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
REPLACE_ATTEMPTS = 5
REPLACE_RETRY_DELAY = 0.015
READ_ATTEMPTS = 8
READ_RETRY_DELAY = 0.02
ADMIN_LOG_LIMIT = 1000  # JSON mode keeps this many admin log entries


class StorageConflict(Exception):
    """A write conflicted with existing data (e.g. a duplicate username or vehicle)."""


def is_unique_violation(error: Exception) -> bool:
    return getattr(error, "code", None) == "23505"


def exact_ilike(value: str) -> str | None:
    """Escape LIKE wildcards so ilike matches the whole value case-insensitively and nothing else.

    PostgREST reads '*' in a like/ilike value as '%' and offers no escape for it, so a value
    containing '*' cannot be matched exactly, and Postgres rejects a NUL byte outright:
    None tells the caller to treat it as matching nothing.
    """
    if "*" in value or "\x00" in value:
        return None
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def http1_copy(session: httpx.Client) -> httpx.Client:
    """A client for the same endpoint with the same headers and timeout, but plain HTTP/1.1.

    supabase-py talks HTTP/2 over one shared connection. When several request threads use it at once the connection
    breaks on Windows (httpx.ReadError WinError 10035), which showed up as random HTTP 500 on every page refresh.
    """
    return httpx.Client(
        base_url=session.base_url,
        headers=session.headers,
        timeout=session.timeout,
        http2=False,
        limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
    )


def use_http1(client: Any) -> None:
    """Replace the HTTP/2 sessions inside a supabase client; leaves the client untouched if its internals differ."""
    try:
        targets = ((client.postgrest, ("session",)), (client.storage, ("session", "_client")))
        for owner, names in targets:
            for name in names:
                current = getattr(owner, name, None)
                if isinstance(current, httpx.Client):
                    setattr(owner, name, http1_copy(current))
    except Exception:
        logger.warning("Could not switch the Supabase client to HTTP/1.1; concurrent requests may fail", exc_info=True)


class Storage:
    def __init__(
        self,
        data_file: Path,
        seed_file: Path | None = None,
        uploads_dir: Path | None = None,
        client: Client | None = None,
        cache_seconds: float = 0,
    ) -> None:
        self.data_file = data_file
        # Routes and their geometry change rarely, so Supabase answers for them are kept this long (0 = never cache).
        self.cache_seconds = cache_seconds
        self._cache: dict[Any, tuple[float, Any]] = {}
        self._cache_lock = threading.Lock()
        # Requests run in a thread pool; on Windows a read that overlaps the file swap of a write fails, so one lock covers both.
        self._file_lock = threading.RLock()
        self.seed_file = seed_file
        self.uploads_dir = uploads_dir if uploads_dir is not None else data_file.parent / "uploads"
        self.client: Client | None = client if client is not None else self._create_client()

    @property
    def using_supabase(self) -> bool:
        return self.client is not None

    def _create_client(self) -> Client | None:
        url = os.getenv("SUPABASE_URL")
        key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        if not url and not key:
            return None
        if not url or not key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set together")
        if create_client is None:
            raise RuntimeError("Install the supabase package to enable Supabase storage")
        client = create_client(url, key)
        use_http1(client)
        return client

    def _cached(self, key: Any, loader: Any) -> Any:
        """Supabase only: reuse a recent answer. Callers must treat what they get back as read-only."""
        if self.client is None or self.cache_seconds <= 0:
            return loader()
        now = time.monotonic()
        with self._cache_lock:
            hit = self._cache.get(key)
        if hit is not None and hit[0] > now:
            return hit[1]
        value = loader()
        with self._cache_lock:
            self._cache[key] = (now + self.cache_seconds, value)
        return value

    def list_routes(self) -> list[dict[str, Any]]:
        if self.client is None:
            return self._read_json()["routes"]
        rows = lambda: self.client.table("routes").select("id,name,label,color,origin_name,destination_name").execute().data or []  # noqa: E731
        return self._cached("routes", lambda: [self._route_from_row(row) for row in rows()])

    def get_route(self, route_id: str) -> dict[str, Any] | None:
        return next((route for route in self.list_routes() if route["id"] == route_id), None)

    def list_vehicles(self, include_disabled: bool = True) -> list[dict[str, Any]]:
        """All vehicles; include_disabled=False leaves out those an admin switched off.

        The filter runs here, not in the query, so a database without the disabled column keeps working.
        """
        if self.client is None:
            vehicles = [self._vehicle_with_flag(item) for item in self._read_json()["vehicles"]]
        else:
            rows = self.client.table("vehicles").select("*").execute().data or []
            vehicles = [self._vehicle_from_row(row) for row in rows]
        return vehicles if include_disabled else [item for item in vehicles if not item["disabled"]]

    def get_vehicle(self, vehicle_id: str) -> dict[str, Any] | None:
        """One vehicle by exact id, without reading the others."""
        if self.client is None:
            found = next((item for item in self._read_json()["vehicles"] if item["id"] == vehicle_id), None)
            return self._vehicle_with_flag(found) if found is not None else None
        if "\x00" in vehicle_id:
            return None
        rows = self.client.table("vehicles").select("*").eq("id", vehicle_id).limit(1).execute().data
        return self._vehicle_from_row(rows[0]) if rows else None

    def read(self) -> dict[str, Any]:
        if self.client is None:
            return self._read_json()
        routes = self.client.table("routes").select("id,name,label,color,origin_name,destination_name").execute().data or []
        vehicles = self.client.table("vehicles").select("*").execute().data or []
        accounts = self.client.table("accounts").select("id,username,status,role").execute().data or []
        owned = {row["account_id"]: row["id"] for row in vehicles if row.get("account_id")}
        drivers = [
            {
                "id": account["id"],
                "username": account["username"],
                "vehicle_id": owned.get(account["id"]),
                "status": account.get("status") or "active",
                "role": account.get("role") or "driver",
            }
            for account in accounts
        ]
        return {
            "routes": [self._route_from_row(route) for route in routes],
            "vehicles": [self._vehicle_from_row(vehicle) for vehicle in vehicles],
            "drivers": drivers,
        }

    def write(self, data: dict[str, Any]) -> None:
        if self.client is None:
            self._write_json(data)
            return
        for vehicle in data.get("vehicles", []):
            self.client.table("vehicles").update(self._vehicle_to_row(vehicle)).eq("id", vehicle["id"]).execute()

    def route_geometry(self, route_id: str, direction: str) -> dict[str, Any] | None:
        if self.client is not None:
            def load() -> dict[str, Any] | None:
                result = self.client.table("route_paths").select("geojson").eq("route_id", route_id).eq("direction", direction).limit(1).execute()
                return result.data[0]["geojson"] if result.data else None

            return self._cached(("geometry", route_id, direction), load)
        route = next((item for item in self._read_json()["routes"] if item["id"] == route_id), None)
        file_name = route.get(f"{direction}_file") if route else None
        path = route_geojson_path(file_name) if file_name else None
        if path is None:
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise HTTPException(status_code=500, detail=f"Route geometry is invalid for {route_id}") from error

    def find_driver(self, username: str) -> dict[str, Any] | None:
        if self.client is None:
            return next((item for item in self._read_json()["drivers"] if item["username"].lower() == username.lower()), None)
        pattern = exact_ilike(username)
        if pattern is None:
            return None
        # status_note comes from migration 004; the backend must still start (and let others sign in) before it is run.
        result = self.client.table("accounts").select("id,username,pin_hash,role,status").ilike("username", pattern).limit(1).execute()
        if not result.data:
            return None
        account = result.data[0]
        if (account.get("status") or "active") == "inactive":
            try:
                notes = self.client.table("accounts").select("status_note").eq("id", account["id"]).limit(1).execute().data
                account["status_note"] = notes[0].get("status_note") if notes else None
            except Exception:
                logger.warning("Could not read status_note (has migration 004 been run?)", exc_info=True)
        vehicle = self.client.table("vehicles").select("id").eq("account_id", account["id"]).limit(1).execute()
        return {
            "id": str(account["id"]),
            "username": account["username"],
            "pin_hash": account["pin_hash"],
            "role": account.get("role") or "driver",
            "status": account.get("status") or "active",
            "status_note": account.get("status_note"),
            "vehicle_id": vehicle.data[0]["id"] if vehicle.data else None,
        }

    def account_state(self, account_id: str) -> dict[str, Any] | None:
        """Current {"status", "role", "vehicle_id"} of an account, or None when it does not exist (used to check tokens)."""
        if self.client is None:
            item = next((d for d in self._read_json()["drivers"] if str(d.get("id")) == account_id), None)
            if item is None:
                return None
            return {"status": item.get("status", "active"), "role": item.get("role", "driver"), "vehicle_id": item.get("vehicle_id")}
        try:
            normalised = str(uuid.UUID(account_id))  # a malformed id must not reach the uuid column
        except ValueError:
            return None
        rows = self.client.table("accounts").select("status,role").eq("id", normalised).limit(1).execute().data
        if not rows:
            return None
        vehicle = self.client.table("vehicles").select("id").eq("account_id", normalised).limit(1).execute().data
        return {"status": rows[0]["status"], "role": rows[0]["role"], "vehicle_id": vehicle[0]["id"] if vehicle else None}

    def driver_exists(self, username: str) -> bool:
        return self.find_driver(username) is not None

    def vehicle_driver_exists(self, vehicle_id: str) -> bool:
        if self.client is None:
            return any((item.get("vehicle_id") or "").lower() == vehicle_id.lower() for item in self._read_json()["drivers"])
        pattern = exact_ilike(vehicle_id)
        if pattern is None:
            return False
        result = self.client.table("vehicles").select("id,account_id").ilike("id", pattern).limit(1).execute()
        return any(row.get("account_id") is not None for row in result.data or [])

    def ensure_seed_admin(self) -> None:
        """Copy seed admin accounts missing from the runtime data (JSON mode only); never overwrite."""
        if self.client is not None or self.seed_file is None or not self.seed_file.exists():
            return
        seed_admins = [
            item for item in json.loads(self.seed_file.read_text(encoding="utf-8")).get("drivers", [])
            if item.get("role") == "admin"
        ]
        data = self._read_json()
        known = {item["username"].lower() for item in data["drivers"]}
        missing = [item for item in seed_admins if item["username"].lower() not in known]
        if not missing:
            return
        data["drivers"].extend(missing)
        self._write_json(data)

    def set_account_pin_hash(self, username: str, pin_hash: str, role: str | None = None) -> None:
        """Replace an account's PIN hash. In Supabase mode `role` restricts the update to accounts with that role."""
        if self.client is None:
            data = self._read_json()
            for item in data["drivers"]:
                if item["username"].lower() == username.lower():
                    item["pin_hash"] = pin_hash
                    item.pop("pin", None)
            self._write_json(data)
            return
        pattern = exact_ilike(username)
        if pattern is None:
            return
        query = self.client.table("accounts").update({"pin_hash": pin_hash}).ilike("username", pattern)
        if role is not None:
            query = query.eq("role", role)
        query.execute()

    def create_driver_account(self, driver: dict[str, Any], vehicle: dict[str, Any] | None) -> dict[str, Any]:
        """Create a driver account and claim its vehicle; on any conflict nothing created here remains.

        Raises StorageConflict("username") or StorageConflict("vehicle").
        """
        if self.client is None:
            return self._create_driver_json(driver, vehicle)
        created_vehicle = False
        if vehicle is not None:
            try:
                self.client.table("vehicles").insert(self._vehicle_to_row(vehicle) | {
                    "id": vehicle["id"],
                    "route_id": vehicle["route_id"],
                }).execute()
            except Exception as error:
                if is_unique_violation(error):
                    raise StorageConflict("vehicle") from error
                raise
            created_vehicle = True
        account_id: str | None = None
        try:
            try:
                inserted = self.client.table("accounts").insert({
                    "username": driver["username"],
                    "pin_hash": driver["pin_hash"],
                    "status": driver.get("status", "active"),
                    "created_vehicle": bool(driver.get("created_vehicle", False)),
                }).execute()
            except Exception as error:
                if is_unique_violation(error):
                    raise StorageConflict("username") from error
                raise
            account = inserted.data[0]
            account_id = str(account["id"])
            linked = self.client.table("vehicles").update({"account_id": account_id}).eq("id", driver["vehicle_id"]).is_("account_id", "null").execute()
            if not linked.data:
                raise StorageConflict("vehicle")
        except Exception:
            self._discard_registration(account_id, driver["vehicle_id"] if created_vehicle else None)
            raise
        return {
            "id": account_id,
            "username": account["username"],
            "pin_hash": account["pin_hash"],
            "vehicle_id": driver["vehicle_id"],
            "role": account.get("role") or "driver",
            "status": account.get("status") or "active",
        }

    def _discard_registration(self, account_id: str | None, vehicle_id: str | None) -> None:
        """Best-effort cleanup of rows created by a registration that did not complete."""
        assert self.client is not None
        if account_id is not None:
            try:
                self.client.table("accounts").delete().eq("id", account_id).execute()
            except Exception:
                logger.exception("Could not remove account %s after a failed registration", account_id)
        if vehicle_id is not None:
            try:
                # Only if still unclaimed: a vehicle someone else linked in the meantime must survive.
                self.client.table("vehicles").delete().eq("id", vehicle_id).is_("account_id", "null").execute()
            except Exception:
                logger.exception("Could not remove vehicle %s after a failed registration", vehicle_id)

    def _create_driver_json(self, driver: dict[str, Any], vehicle: dict[str, Any] | None) -> dict[str, Any]:
        data = self._read_json()
        if any(item["username"].lower() == driver["username"].lower() for item in data["drivers"]):
            raise StorageConflict("username")
        if any((item.get("vehicle_id") or "").lower() == driver["vehicle_id"].lower() for item in data["drivers"]):
            raise StorageConflict("vehicle")
        created = {
            **driver,
            "id": f"driver-{driver['username']}",
            "role": "driver",
            "status": driver.get("status", "active"),
            "created_vehicle": bool(driver.get("created_vehicle", False)),
        }
        if vehicle is not None:
            data["vehicles"].append(vehicle)
        data["drivers"].append(created)
        self._write_json(data)
        return created

    @staticmethod
    def _account_uuid(account_id: str) -> str | None:
        try:
            return str(uuid.UUID(account_id))  # a malformed id must not reach the uuid column
        except (ValueError, AttributeError, TypeError):
            return None

    def list_driver_accounts(self, status: str | None = None) -> list[dict[str, Any]]:
        """Driver accounts (never admins), newest first, optionally only those with `status`."""
        if self.client is None:
            data = self._read_json()
            routes = {item["id"]: item.get("route_id") for item in data["vehicles"]}
            drivers = [
                item for item in data["drivers"]
                if item.get("role", "driver") == "driver" and (status is None or item.get("status", "active") == status)
            ]
            return [
                {
                    "id": str(item["id"]),
                    "username": item["username"],
                    "status": item.get("status", "active"),
                    "status_note": item.get("status_note"),
                    "vehicle_id": item.get("vehicle_id"),
                    "route_id": routes.get(item.get("vehicle_id")),
                    "created_at": None,
                    "last_login_at": None,
                }
                for item in reversed(drivers)
            ]
        query = self.client.table("accounts").select("id,username,status,status_note,created_at,last_login_at").eq("role", "driver")
        if status is not None:
            query = query.eq("status", status)
        accounts = query.order("created_at", desc=True).execute().data or []
        vehicles = self.client.table("vehicles").select("id,route_id,account_id").execute().data or []
        owned = {str(row["account_id"]): row for row in vehicles if row.get("account_id")}
        return [
            {
                "id": str(account["id"]),
                "username": account["username"],
                "status": account.get("status") or "active",
                "status_note": account.get("status_note"),
                "vehicle_id": owned[str(account["id"])]["id"] if str(account["id"]) in owned else None,
                "route_id": owned[str(account["id"])]["route_id"] if str(account["id"]) in owned else None,
                "created_at": account.get("created_at"),
                "last_login_at": account.get("last_login_at"),
            }
            for account in accounts
        ]

    def get_account(self, account_id: str) -> dict[str, Any] | None:
        """{"id","username","role","status","status_note","vehicle_id","created_vehicle"} or None when there is no such account."""
        if self.client is None:
            item = next((d for d in self._read_json()["drivers"] if str(d.get("id")) == account_id), None)
            if item is None:
                return None
            return {
                "id": str(item["id"]),
                "username": item["username"],
                "role": item.get("role", "driver"),
                "status": item.get("status", "active"),
                "status_note": item.get("status_note"),
                "vehicle_id": item.get("vehicle_id"),
                "created_vehicle": bool(item.get("created_vehicle", False)),
            }
        normalised = self._account_uuid(account_id)
        if normalised is None:
            return None
        rows = self.client.table("accounts").select("id,username,role,status,status_note,created_vehicle").eq("id", normalised).limit(1).execute().data
        if not rows:
            return None
        account = rows[0]
        vehicle = self.client.table("vehicles").select("id").eq("account_id", normalised).limit(1).execute().data
        return {
            "id": str(account["id"]),
            "username": account["username"],
            "role": account.get("role") or "driver",
            "status": account.get("status") or "active",
            "status_note": account.get("status_note"),
            "vehicle_id": vehicle[0]["id"] if vehicle else None,
            "created_vehicle": bool(account.get("created_vehicle")),
        }

    def set_account_status(self, account_id: str, status: str, note: str | None = None, expected: str | None = None) -> bool:
        """Change an account's status; the note (the suspension reason) is kept only while the status is inactive.

        With `expected`, nothing changes unless the account is currently in that status; returns False then.
        """
        note = note if status == "inactive" else None
        changed_at = datetime.now(timezone.utc).isoformat()
        if self.client is None:
            with self._file_lock:
                data = self._read_json()
                for item in data["drivers"]:
                    if str(item.get("id")) == account_id:
                        if expected is not None and item.get("status", "active") != expected:
                            return False
                        item["status"] = status
                        item["status_note"] = note
                        item["status_changed_at"] = changed_at
                        self._write_json(data)
                        return True
            return False
        normalised = self._account_uuid(account_id)
        if normalised is None:
            return False
        query = self.client.table("accounts").update(
            {"status": status, "status_note": note, "status_changed_at": changed_at}
        ).eq("id", normalised)
        if expected is not None:
            query = query.eq("status", expected)
        return bool(query.execute().data)

    def reject_pending_account(self, account_id: str) -> dict[str, Any]:
        """Delete a pending account and release its vehicle.

        The vehicle is deleted too only when registration created it and it has no trip or position.
        Raises LookupError when there is no such account and StorageConflict("status") when it is not pending.
        """
        if self.client is None:
            with self._file_lock:
                data = self._read_json()
                item = next((d for d in data["drivers"] if str(d.get("id")) == account_id), None)
                if item is None:
                    raise LookupError("account")
                if item.get("status", "active") != "pending":
                    raise StorageConflict("status")
                vehicle_id = item.get("vehicle_id")
                data["drivers"] = [d for d in data["drivers"] if d is not item]
                vehicle = next((v for v in data["vehicles"] if v["id"] == vehicle_id), None) if vehicle_id else None
                location = (vehicle or {}).get("location") or {}
                deleted = bool(
                    vehicle is not None and item.get("created_vehicle") and not vehicle.get("disabled")
                    and location.get("latitude") is None and location.get("longitude") is None
                )
                if deleted:
                    data["vehicles"] = [v for v in data["vehicles"] if v is not vehicle]
                self._write_json(data)
            return {"username": item["username"], "vehicle_id": vehicle_id, "vehicle_deleted": deleted}
        normalised = self._account_uuid(account_id)
        rows = (
            self.client.table("accounts").select("id,username,status,created_vehicle").eq("id", normalised).limit(1).execute().data
            if normalised is not None else []
        )
        if not rows:
            raise LookupError("account")
        account = rows[0]
        if (account.get("status") or "active") != "pending":
            raise StorageConflict("status")
        owned = self.client.table("vehicles").select("*").eq("account_id", normalised).limit(1).execute().data
        vehicle = owned[0] if owned else None
        if vehicle is not None:
            # The foreign key also does this (on delete set null); doing it first keeps both stores alike.
            self.client.table("vehicles").update({"account_id": None}).eq("id", vehicle["id"]).execute()
        try:
            removed_account = self.client.table("accounts").delete().eq("id", normalised).eq("status", "pending").execute()
            if not removed_account.data:
                raise StorageConflict("status")
        except Exception:
            if vehicle is not None:
                self.client.table("vehicles").update({"account_id": normalised}).eq("id", vehicle["id"]).execute()
            raise
        deleted = False
        if vehicle is not None and account.get("created_vehicle"):
            deleted = self._delete_abandoned_vehicle(vehicle)
        return {"username": account["username"], "vehicle_id": vehicle["id"] if vehicle else None, "vehicle_deleted": deleted}

    def _delete_abandoned_vehicle(self, vehicle: dict[str, Any]) -> bool:
        """Delete an unowned vehicle row without position, trip or history (Supabase only); True when it was removed."""
        try:
            if vehicle.get("status", "offline") != "offline" or vehicle.get("disabled") or not self._vehicle_is_unused(vehicle):
                return False
            # Only if still unclaimed: a vehicle someone else linked in the meantime must survive.
            removed = self.client.table("vehicles").delete().eq("id", vehicle["id"]).is_("account_id", "null").execute()
            return bool(removed.data)
        except Exception:
            logger.warning("Could not remove abandoned vehicle %s", vehicle["id"], exc_info=True)
            return False

    def _vehicle_is_unused(self, vehicle: dict[str, Any]) -> bool:
        """True when a vehicle row has no position, no trip and no location history (Supabase only)."""
        if vehicle.get("current_latitude") is not None or vehicle.get("current_longitude") is not None:
            return False
        for table in ("trips", "vehicle_locations"):
            if self.client.table(table).select("vehicle_id").eq("vehicle_id", vehicle["id"]).limit(1).execute().data:
                return False
        return True

    def assign_vehicle(self, account_id: str, vehicle_id: str) -> str:
        """Give an account the vehicle (matched ignoring case) and free the one it had; returns the vehicle's real id.

        Raises LookupError when the account or the vehicle does not exist, StorageConflict("vehicle")
        when another account owns the vehicle and StorageConflict("disabled") when the vehicle is switched off.
        """
        if self.client is None:
            with self._file_lock:
                data = self._read_json()
                item = next((d for d in data["drivers"] if str(d.get("id")) == account_id), None)
                if item is None:
                    raise LookupError("account")
                vehicle = next((v for v in data["vehicles"] if v["id"].lower() == vehicle_id.lower()), None)
                if vehicle is None:
                    raise LookupError("vehicle")
                if vehicle.get("disabled") and (item.get("vehicle_id") or "").lower() != vehicle["id"].lower():
                    raise StorageConflict("disabled")
                if any(d is not item and (d.get("vehicle_id") or "").lower() == vehicle["id"].lower() for d in data["drivers"]):
                    raise StorageConflict("vehicle")
                previous_id = item.get("vehicle_id")
                if (previous_id or "").lower() != vehicle["id"].lower():
                    # The new vehicle belongs to the fleet, so a later rejection must never delete it.
                    abandoned = item.get("created_vehicle") and previous_id
                    item["created_vehicle"] = False
                    item["vehicle_id"] = vehicle["id"]
                    if abandoned:
                        old = next((v for v in data["vehicles"] if v["id"] == previous_id), None)
                        location = (old or {}).get("location") or {}
                        if (
                            old is not None and old.get("status", "offline") == "offline" and not old.get("disabled")  # a running one is stopped by the caller first
                            and location.get("latitude") is None and location.get("longitude") is None
                            and not any((d.get("vehicle_id") or "").lower() == previous_id.lower() for d in data["drivers"])
                        ):
                            data["vehicles"] = [v for v in data["vehicles"] if v is not old]
                else:
                    item["vehicle_id"] = vehicle["id"]
                self._write_json(data)
            return vehicle["id"]
        normalised = self._account_uuid(account_id)
        if normalised is None or not self.client.table("accounts").select("id").eq("id", normalised).limit(1).execute().data:
            raise LookupError("account")
        pattern = exact_ilike(vehicle_id)
        rows = self.client.table("vehicles").select("*").ilike("id", pattern).limit(1).execute().data if pattern is not None else []
        if not rows:
            raise LookupError("vehicle")
        target = rows[0]
        if target.get("account_id") is not None and str(target["account_id"]) == normalised:
            return target["id"]
        if target.get("disabled"):
            raise StorageConflict("disabled")
        if target.get("account_id") is not None:
            raise StorageConflict("vehicle")
        previous = self.client.table("vehicles").select("*").eq("account_id", normalised).execute().data or []
        owner = self.client.table("accounts").select("created_vehicle").eq("id", normalised).limit(1).execute().data
        was_created = bool(owner and owner[0].get("created_vehicle"))
        self.client.table("vehicles").update({"account_id": None}).eq("account_id", normalised).execute()
        try:
            linked = self.client.table("vehicles").update({"account_id": normalised}).eq("id", target["id"]).is_("account_id", "null").execute()
            if not linked.data:
                raise StorageConflict("vehicle")
        except Exception as error:
            for row in previous:  # put the old vehicle back so a failed move changes nothing
                self.client.table("vehicles").update({"account_id": normalised}).eq("id", row["id"]).execute()
            if isinstance(error, StorageConflict):
                raise
            if is_unique_violation(error):
                raise StorageConflict("vehicle") from error
            raise
        self.client.table("accounts").update({"created_vehicle": False}).eq("id", normalised).execute()
        if was_created:
            for row in previous:
                self._delete_abandoned_vehicle(row)
        return target["id"]

    def append_admin_log(self, admin_id: str, action: str, target: str, detail: dict[str, Any] | None = None) -> None:
        """Record one admin action. `target` is a username (the account may be deleted later)."""
        at = datetime.now(timezone.utc).isoformat()
        if self.client is not None:
            self.client.table("admin_log").insert(
                {"at": at, "admin_id": admin_id, "action": action, "target": target, "detail": detail}
            ).execute()
            return
        with self._file_lock:
            data = self._read_json()
            log = data.get("admin_log")
            if not isinstance(log, list):
                log = []
            log.append({"at": at, "admin_id": admin_id, "action": action, "target": target, "detail": detail})
            data["admin_log"] = log[-ADMIN_LOG_LIMIT:]
            self._write_json(data)

    def list_admin_log(self, limit: int) -> list[dict[str, Any]]:
        """The latest admin actions, newest first, with the admin's username (the id when it cannot be found)."""
        if self.client is None:
            data = self._read_json()
            names = {str(d.get("id")): d["username"] for d in data["drivers"]}
            entries = list(reversed(data.get("admin_log") or []))[:limit]
            return [
                {"at": e["at"], "admin": names.get(str(e.get("admin_id")), e.get("admin_id")),
                 "action": e["action"], "target": e["target"], "detail": e.get("detail")}
                for e in entries
            ]
        rows = self.client.table("admin_log").select("at,admin_id,action,target,detail").order("at", desc=True).limit(limit).execute().data or []
        ids = sorted({r["admin_id"] for r in rows if r.get("admin_id") and self._account_uuid(r["admin_id"])})
        names: dict[str, str] = {}
        if ids:
            accounts = self.client.table("accounts").select("id,username").in_("id", ids).execute().data or []
            names = {str(a["id"]): a["username"] for a in accounts}
        return [
            {"at": r["at"], "admin": names.get(str(r.get("admin_id")), r.get("admin_id")),
             "action": r["action"], "target": r["target"], "detail": r.get("detail")}
            for r in rows
        ]

    def purge_old_admin_log(self, before_iso: str) -> int:
        """Delete admin log entries older than `before_iso`; returns how many were removed."""
        if self.client is not None:
            result = (
                self.client.table("admin_log")
                .delete(count=CountMethod.exact, returning=ReturnMethod.minimal)
                .lt("at", before_iso)
                .execute()
            )
            return result.count or 0
        cutoff = datetime.fromisoformat(before_iso)
        with self._file_lock:
            data = self._read_json()
            log = data.get("admin_log") or []
            kept = [e for e in log if datetime.fromisoformat(e["at"]) >= cutoff]
            if len(kept) == len(log):
                return 0
            data["admin_log"] = kept
            self._write_json(data)
            return len(log) - len(kept)

    def touch_login(self, username: str) -> None:
        """Record the last successful login (Supabase only); a failure here must never break login."""
        if self.client is None:
            return
        pattern = exact_ilike(username)
        if pattern is None:
            return
        try:
            self.client.table("accounts").update({"last_login_at": datetime.now(timezone.utc).isoformat()}).ilike("username", pattern).execute()
        except Exception:
            logger.warning("Could not record last login for %s", username, exc_info=True)

    def ensure_admin_account(self, pin_hash: str) -> None:
        """Create the admin account in Supabase when no admin exists; never overwrite (JSON mode: no-op)."""
        if self.client is None:
            return
        if self.client.table("accounts").select("id").eq("role", "admin").limit(1).execute().data:
            return
        try:
            self.client.table("accounts").insert({"username": "admin", "role": "admin", "pin_hash": pin_hash}).execute()
        except Exception as error:
            if not is_unique_violation(error):
                raise
            logger.error("Cannot create the admin account: the username 'admin' is already used by a non-admin account")

    def update_vehicle(self, vehicle: dict[str, Any]) -> None:
        if self.client is None:
            with self._file_lock:
                data = self._read_json()
                for index, current in enumerate(data["vehicles"]):
                    if current["id"] == vehicle["id"]:
                        # A vehicle object read earlier must never switch a vehicle back on (or off): keep the stored flag.
                        replacement = {key: value for key, value in vehicle.items() if key not in ("disabled", "disabled_at")}
                        for key in ("disabled", "disabled_at"):
                            if key in current:
                                replacement[key] = current[key]
                        data["vehicles"][index] = replacement
                        break
                self._write_json(data)
            return
        self.client.table("vehicles").update(self._vehicle_to_row(vehicle)).eq("id", vehicle["id"]).execute()

    def set_vehicle_disabled(self, vehicle_id: str, disabled: bool, *, expected: bool) -> bool:
        """Switch a vehicle off or on, only if it is currently `expected`; False when it is not or does not exist."""
        disabled_at = datetime.now(timezone.utc).isoformat() if disabled else None
        if self.client is None:
            with self._file_lock:
                data = self._read_json()
                for item in data["vehicles"]:
                    if item["id"] == vehicle_id:
                        if bool(item.get("disabled")) != expected:
                            return False
                        item["disabled"] = disabled
                        item["disabled_at"] = disabled_at
                        self._write_json(data)
                        return True
            return False
        if "\x00" in vehicle_id:
            return False
        rows = self.client.table("vehicles").select("*").eq("id", vehicle_id).limit(1).execute().data
        if not rows:
            return False
        if "disabled" not in rows[0]:
            raise RuntimeError("The vehicles.disabled column is missing; run migration 005_vehicle_disable.sql")
        try:
            changed = self.client.table("vehicles").update(
                {"disabled": disabled, "disabled_at": disabled_at}
            ).eq("id", vehicle_id).eq("disabled", expected).execute()
        except Exception as error:
            text = str(error)
            if getattr(error, "code", None) == "42703" or ("disabled" in text and "column" in text):
                raise RuntimeError("The vehicles.disabled column is missing; run migration 005_vehicle_disable.sql") from error
            raise
        return bool(changed.data)

    def list_vehicles_with_drivers(self) -> list[dict[str, Any]]:
        """Every vehicle with the account linked to it (any status) as {"id","username","status"}, or None."""
        if self.client is None:
            data = self._read_json()
            owners = {(d.get("vehicle_id") or "").lower(): d for d in data["drivers"] if d.get("vehicle_id")}
            result = []
            for item in data["vehicles"]:
                owner = owners.get(item["id"].lower())
                driver = (
                    {"id": str(owner["id"]), "username": owner["username"], "status": owner.get("status", "active")}
                    if owner is not None else None
                )
                result.append({**self._vehicle_with_flag(item), "driver": driver})
            return result
        rows = self.client.table("vehicles").select("*").execute().data or []
        accounts = self.client.table("accounts").select("id,username,status").execute().data or []
        by_id = {str(a["id"]): a for a in accounts}
        result = []
        for row in rows:
            owner = by_id.get(str(row["account_id"])) if row.get("account_id") else None
            driver = (
                {"id": str(owner["id"]), "username": owner["username"], "status": owner.get("status") or "active"}
                if owner is not None else None
            )
            result.append({**self._vehicle_from_row(row), "driver": driver})
        return result

    def start_trip(self, vehicle_id: str, driver_id: str) -> str | None:
        """Return the vehicle's running trip, opening one for the account if none exists.

        `driver_id` is the account id. One running trip per vehicle is enforced by a
        partial unique index, so a concurrent start gets the existing trip back.
        """
        if self.client is None:
            return None
        running = self._running_trip_id(vehicle_id)
        if running:
            return running
        try:
            result = self.client.table("trips").insert({
                "vehicle_id": vehicle_id,
                "account_id": driver_id,
                "status": "running",
            }).execute()
        except Exception as error:
            if not is_unique_violation(error):
                raise
            running = self._running_trip_id(vehicle_id)
            if running:
                return running
            raise
        return result.data[0]["id"]

    def _running_trip_id(self, vehicle_id: str) -> str | None:
        result = self.client.table("trips").select("id").eq("vehicle_id", vehicle_id).eq("status", "running").limit(1).execute()
        return result.data[0]["id"] if result.data else None

    def active_trip(self, vehicle_id: str, driver_id: str) -> str | None:
        if self.client is None:
            return None
        result = self.client.table("trips").select("id").eq("vehicle_id", vehicle_id).eq("account_id", driver_id).eq("status", "running").limit(1).execute()
        return result.data[0]["id"] if result.data else None

    def stop_trips(self, vehicle_id: str, driver_id: str) -> None:
        if self.client is not None:
            self.client.table("trips").update({
                "status": "stopped",
                "stopped_at": datetime.now(timezone.utc).isoformat(),
            }).eq("vehicle_id", vehicle_id).eq("account_id", driver_id).eq("status", "running").execute()

    def stop_vehicle_trips(self, vehicle_id: str) -> None:
        """Close every running trip of a vehicle whatever driver opened it (used by auto-stop)."""
        if self.client is not None:
            self.client.table("trips").update({
                "status": "stopped",
                "stopped_at": datetime.now(timezone.utc).isoformat(),
            }).eq("vehicle_id", vehicle_id).eq("status", "running").execute()

    def set_vehicle_status(self, vehicle_id: str, status: str) -> None:
        """Change only the status so a location written meanwhile is not overwritten."""
        if self.client is None:
            with self._file_lock:
                data = self._read_json()
                for vehicle in data["vehicles"]:
                    if vehicle["id"] == vehicle_id:
                        vehicle["status"] = status
                self._write_json(data)
            return
        self.client.table("vehicles").update({
            "status": status,
            "status_changed_at": datetime.now(timezone.utc).isoformat(),
        }).eq("id", vehicle_id).execute()

    def record_location(self, vehicle_id: str, location: dict[str, Any], trip_id: str | None) -> None:
        if self.client is not None:
            self.client.table("vehicle_locations").insert({
                "vehicle_id": vehicle_id,
                "trip_id": trip_id,
                "latitude": location["latitude"],
                "longitude": location["longitude"],
                "accuracy": location.get("accuracy"),
            }).execute()

    def add_report(self, report: dict[str, Any], images: list[tuple[str, bytes]]) -> None:
        """Store a report. JSON mode keeps image files in <uploads_dir>/<report id>/<index>.<ext>;
        Supabase mode keeps them in the report-images bucket under the same relative path."""
        if self.client is not None:
            self._add_report_supabase(report, images)
            return
        report_dir = self.uploads_dir / report["id"]
        stored = {**report, "images": [{"ext": extension} for extension, _ in images]}
        try:
            if images:
                report_dir.mkdir(parents=True, exist_ok=True)
                for index, (extension, content) in enumerate(images):
                    (report_dir / f"{index}.{extension}").write_bytes(content)
            data = self._read_json()
            data.setdefault("reports", []).append(stored)
            self._write_json(data)
        except Exception:
            shutil.rmtree(report_dir, ignore_errors=True)
            raise

    def purge_old_locations(self, before: str, batch_size: int = 500, max_batches: int = 100) -> int:
        """Delete GPS history recorded before `before` (an ISO timestamp); Supabase only, JSON mode keeps none.

        Rows go in batches and a run is capped at batch_size * max_batches, so one pass cannot hold the database for long.
        """
        if self.client is None:
            return 0
        deleted = 0
        for _ in range(max_batches):
            rows = self.client.table("vehicle_locations").select("id").lt("recorded_at", before).limit(batch_size).execute().data
            ids = [row["id"] for row in rows]
            if not ids:
                break
            self.client.table("vehicle_locations").delete().in_("id", ids).execute()
            deleted += len(ids)
        return deleted

    def purge_closed_reports(self, before: str, limit: int = 100) -> int:
        """Delete reports closed before `before`, with their images. Open reports are never touched.

        A report whose image files cannot be removed is kept for the next run instead of leaving orphan files behind.
        """
        if self.client is not None:
            return self._purge_closed_reports_supabase(before, limit)
        cutoff = datetime.fromisoformat(before)
        data = self._read_json()
        reports = data.get("reports", [])
        expired = [
            item for item in reports
            if item["status"] == "closed" and item.get("closed_at") and datetime.fromisoformat(item["closed_at"]) < cutoff
        ][:limit]
        if not expired:
            return 0
        expired_ids = {item["id"] for item in expired}
        data["reports"] = [item for item in reports if item["id"] not in expired_ids]
        self._write_json(data)
        for report_id in expired_ids:  # ids come from stored data, never from a request
            shutil.rmtree(self.uploads_dir / report_id, ignore_errors=True)
        return len(expired_ids)

    def record_visit(self, day: str, visitor_id: str) -> None:
        """Count one visit for (Thai day, anonymous visitor id)."""
        if self.client is not None:
            self.client.rpc("record_visit", {"p_day": day, "p_visitor": visitor_id}).execute()
            return
        with self._file_lock:  # hold across read-modify-write so concurrent requests do not lose counts
            data = self._read_json()
            if not isinstance(data.get("visits"), dict):
                data["visits"] = {}
            if not isinstance(data["visits"].get(day), dict):
                data["visits"][day] = {}
            counts = data["visits"][day]
            if type(counts.get(visitor_id)) is not int:
                counts[visitor_id] = 0
            counts[visitor_id] = counts.get(visitor_id, 0) + 1
            self._write_json(data)

    def visit_summary(self, today: str) -> dict[str, Any]:
        if self.client is not None:
            data = self.client.rpc("visit_summary", {"p_today": today}).execute().data
            if isinstance(data, list):
                data = data[0] if data else None
            if isinstance(data, dict) and data:
                return data
            logger.warning("visit_summary returned no data; reporting zero visits")
            return summarize({}, today)
        return summarize(self._read_json().get("visits", {}), today)

    def purge_old_visits(self, before_day: str) -> int:
        """Drop visit counts for days before `before_day`; returns the number of (day, visitor) entries removed."""
        if self.client is not None:
            result = (
                self.client.table("daily_visitors")
                .delete(count=CountMethod.exact, returning=ReturnMethod.minimal)
                .lt("day", before_day)
                .execute()
            )
            return result.count or 0
        with self._file_lock:
            data = self._read_json()
            visits = data.get("visits")
            if not isinstance(visits, dict):
                return 0
            old_days = [day for day in visits if day < before_day]
            if not old_days:
                return 0
            removed = sum(len(visits[day]) for day in old_days if isinstance(visits[day], dict))  # malformed days are dropped, counted 0
            for day in old_days:
                del visits[day]
            self._write_json(data)
            return removed

    def _purge_closed_reports_supabase(self, before: str, limit: int) -> int:
        rows = (
            self.client.table("reports").select("id").eq("status", "closed").lt("closed_at", before)
            .order("closed_at").limit(limit).execute().data
        )
        bucket = self.client.storage.from_(REPORT_IMAGE_BUCKET)
        deleted = 0
        for row in rows:
            report_id = row["id"]
            try:
                images = self.client.table("report_images").select("storage_path").eq("report_id", report_id).execute().data
                paths = [image["storage_path"] for image in images]
                if paths:
                    bucket.remove(paths)
                self.client.table("report_images").delete().eq("report_id", report_id).execute()
                self.client.table("reports").delete().eq("id", report_id).execute()
            except Exception:
                logger.warning("Could not purge report %s; keeping it for the next run", report_id, exc_info=True)
                continue
            deleted += 1
        return deleted

    def _add_report_supabase(self, report: dict[str, Any], images: list[tuple[str, bytes]]) -> None:
        report_id = report["id"]
        route_id = report.get("route_id") or None
        if route_id is not None:
            known = self.client.table("routes").select("id").eq("id", route_id).limit(1).execute()
            route_id = route_id if known.data else None
        bucket = self.client.storage.from_(REPORT_IMAGE_BUCKET)
        uploaded: list[str] = []
        row_attempted = False
        try:
            image_rows = []
            for index, (extension, content) in enumerate(images):
                path = f"{report_id}/{index}.{extension}"
                content_type = IMAGE_CONTENT_TYPES[extension]
                bucket.upload(path, content, {"content-type": content_type})
                uploaded.append(path)
                image_rows.append({"report_id": report_id, "position": index, "storage_path": path, "content_type": content_type})
            row_attempted = True
            self.client.table("reports").insert({
                "id": report_id,
                "created_at": report["created_at"],
                "message": report["message"],
                "status": report.get("status", "new"),
                "closed_at": report.get("closed_at"),
                "route_id": route_id,
                "page": report.get("page"),
                "user_agent": report.get("user_agent"),
            }).execute()
            if image_rows:
                self.client.table("report_images").insert(image_rows).execute()
        except Exception:
            if row_attempted:
                self._best_effort(lambda: self.client.table("reports").delete().eq("id", report_id).execute())
            if uploaded:
                self._best_effort(lambda: bucket.remove(uploaded))
            raise

    @staticmethod
    def _best_effort(action: Any) -> None:
        try:
            action()
        except Exception:
            logger.exception("Report cleanup failed")

    @staticmethod
    def _report_uuid(report_id: str) -> str | None:
        """Normalise a report id from a URL to 32 lowercase hex, or None if it cannot be a uuid."""
        return report_id.replace("-", "").lower() if REPORT_ID_PATTERN.fullmatch(report_id) else None

    def _reports_from_rows(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        images_by_report: dict[str, list[dict[str, Any]]] = {}
        ids = [row["id"] for row in rows]
        for start in range(0, len(ids), 50):
            result = self.client.table("report_images").select("report_id,position,storage_path").in_("report_id", ids[start:start + 50]).order("position").execute()
            for item in result.data or []:
                images_by_report.setdefault(str(item["report_id"]).replace("-", ""), []).append(item)
        reports = []
        for row in rows:
            report_id = str(row["id"]).replace("-", "")
            images = sorted(images_by_report.get(report_id, []), key=lambda item: item["position"])
            reports.append({
                "id": report_id,
                "created_at": row["created_at"],
                "message": row["message"],
                "status": row["status"],
                "closed_at": row.get("closed_at"),
                "route_id": row.get("route_id"),
                "page": row.get("page"),
                "user_agent": row.get("user_agent") or "",
                "images": [{"ext": item["storage_path"].rsplit(".", 1)[-1]} for item in images],
            })
        return reports

    def list_reports(self, status: str = "all") -> list[dict[str, Any]]:
        if self.client is not None:
            query = self.client.table("reports").select("*")
            if status != "all":
                query = query.eq("status", status)
            return self._reports_from_rows(query.order("created_at", desc=True).execute().data or [])
        reports = self._read_json().get("reports", [])
        selected = [item for item in reports if status == "all" or item["status"] == status]
        return list(reversed(selected))

    def get_report(self, report_id: str) -> dict[str, Any] | None:
        if self.client is not None:
            normalised = self._report_uuid(report_id)
            if normalised is None:
                return None
            rows = self.client.table("reports").select("*").eq("id", normalised).limit(1).execute().data or []
            return self._reports_from_rows(rows)[0] if rows else None
        return next((item for item in self._read_json().get("reports", []) if item["id"] == report_id), None)

    def close_report(self, report_id: str) -> dict[str, Any] | None:
        if self.client is not None:
            report = self.get_report(report_id)
            if report is None:
                return None
            if report["status"] != "closed":
                # Matching on status='new' keeps closed_at from being overwritten by a concurrent close.
                self.client.table("reports").update({
                    "status": "closed",
                    "closed_at": datetime.now(timezone.utc).isoformat(),
                }).eq("id", report["id"]).eq("status", "new").execute()
                report = self.get_report(report["id"])
            return report
        data = self._read_json()
        report = next((item for item in data.get("reports", []) if item["id"] == report_id), None)
        if report is None:
            return None
        if report["status"] != "closed":
            report["status"] = "closed"
            report["closed_at"] = datetime.now(timezone.utc).isoformat()
            self._write_json(data)
        return report

    def report_image(self, report_id: str, index: int) -> tuple[str, bytes] | None:
        if self.client is not None:
            normalised = self._report_uuid(report_id)
            if normalised is None or not 0 <= index <= 2:
                return None
            rows = self.client.table("report_images").select("storage_path").eq("report_id", normalised).eq("position", index).limit(1).execute().data or []
            if not rows:
                return None
            path = rows[0]["storage_path"]
            try:
                content = self.client.storage.from_(REPORT_IMAGE_BUCKET).download(path)
            except Exception:
                logger.warning("Report image %s could not be downloaded", path, exc_info=True)
                return None
            return path.rsplit(".", 1)[-1], content
        # The id and index are checked against stored data first, so request values never reach the filesystem.
        report = self.get_report(report_id)
        if report is None or not 0 <= index < len(report.get("images", [])):
            return None
        extension = report["images"][index]["ext"]
        try:
            return extension, (self.uploads_dir / report["id"] / f"{index}.{extension}").read_bytes()
        except OSError:
            return None

    def _read_json(self) -> dict[str, Any]:
        with self._file_lock:
            if not self.data_file.exists() and self.seed_file is not None and self.seed_file.exists():
                self.data_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(self.seed_file, self.data_file)
            if not self.data_file.exists():
                raise HTTPException(status_code=500, detail="Backend data file is missing")
            for attempt in range(READ_ATTEMPTS):
                try:
                    return json.loads(self.data_file.read_text(encoding="utf-8"))
                except json.JSONDecodeError as error:
                    raise HTTPException(status_code=500, detail="Backend data file is invalid") from error
                except (PermissionError, FileNotFoundError):
                    # Another program (or a second backend process) is swapping the file right now.
                    if attempt < READ_ATTEMPTS - 1:
                        time.sleep(READ_RETRY_DELAY)
            raise HTTPException(status_code=503, detail="Backend data file is busy, try again")

    def _write_json(self, data: dict[str, Any]) -> None:
        with self._file_lock:
            self._write_json_locked(data)

    def _write_json_locked(self, data: dict[str, Any]) -> None:
        # Write a uniquely named temp file next to the target and swap it in, so readers never see a half-written file.
        content = json.dumps(data, ensure_ascii=False, indent=2)
        descriptor, temp_name = tempfile.mkstemp(dir=self.data_file.parent, prefix=self.data_file.name, suffix=".tmp")
        temp_file = Path(temp_name)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                handle.write(content)
            # On Windows a reader holding the target open makes os.replace fail briefly, so retry.
            for attempt in range(REPLACE_ATTEMPTS):
                try:
                    os.replace(temp_file, self.data_file)
                    break
                except PermissionError:
                    if attempt == REPLACE_ATTEMPTS - 1:
                        raise
                    time.sleep(REPLACE_RETRY_DELAY)
        except BaseException:
            temp_file.unlink(missing_ok=True)
            raise

    @staticmethod
    def _route_from_row(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "label": row["label"],
            "color": row["color"],
            "origin_name": row.get("origin_name"),
            "destination_name": row.get("destination_name"),
        }

    @staticmethod
    def _vehicle_from_row(row: dict[str, Any]) -> dict[str, Any]:
        location = None
        if row.get("current_latitude") is not None and row.get("current_longitude") is not None:
            location = {
                "latitude": row["current_latitude"],
                "longitude": row["current_longitude"],
                "accuracy": row.get("current_accuracy"),
            }
        return {
            "id": row["id"],
            "route_id": row["route_id"],
            "direction": row["direction"],
            "status": row["status"],
            "location": location,
            "last_updated": row.get("last_seen_at"),
            "status_changed_at": row.get("status_changed_at"),
            "disabled": bool(row.get("disabled")),
            "disabled_at": row.get("disabled_at"),
        }

    @staticmethod
    def _vehicle_with_flag(vehicle: dict[str, Any]) -> dict[str, Any]:
        """A JSON-mode vehicle with disabled/disabled_at filled in (vehicles stored before the flag have neither)."""
        return {**vehicle, "disabled": bool(vehicle.get("disabled")), "disabled_at": vehicle.get("disabled_at")}

    @staticmethod
    def _vehicle_to_row(vehicle: dict[str, Any]) -> dict[str, Any]:
        location = vehicle.get("location") or {}
        row = {
            "direction": vehicle["direction"],
            "status": vehicle["status"],
            "current_latitude": location.get("latitude"),
            "current_longitude": location.get("longitude"),
            "current_accuracy": location.get("accuracy"),
            "last_seen_at": vehicle.get("last_updated"),
        }
        if "status_changed_at" in vehicle:
            row["status_changed_at"] = vehicle["status_changed_at"]
        return row
