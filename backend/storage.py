from __future__ import annotations

import json
import logging
import os
import shutil
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from backend.geometry import route_geojson_path

try:
    from supabase import Client, create_client
except ImportError:  # Supabase remains optional until the migration is enabled.
    Client = Any  # type: ignore[assignment,misc]
    create_client = None

logger = logging.getLogger(__name__)

REPLACE_ATTEMPTS = 5
REPLACE_RETRY_DELAY = 0.015


class StorageConflict(Exception):
    """A write conflicted with existing data (e.g. a duplicate username or vehicle)."""


def is_unique_violation(error: Exception) -> bool:
    return getattr(error, "code", None) == "23505"


def exact_ilike(value: str) -> str | None:
    """Escape LIKE wildcards so ilike matches the whole value case-insensitively and nothing else.

    PostgREST reads '*' in a like/ilike value as '%' and offers no escape for it, so a value
    containing '*' cannot be matched exactly: None tells the caller to treat it as matching nothing.
    """
    if "*" in value:
        return None
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class Storage:
    def __init__(self, data_file: Path, seed_file: Path | None = None, uploads_dir: Path | None = None, client: Client | None = None) -> None:
        self.data_file = data_file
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
        return create_client(url, key)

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
            result = self.client.table("route_paths").select("geojson").eq("route_id", route_id).eq("direction", direction).limit(1).execute()
            return result.data[0]["geojson"] if result.data else None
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
        result = self.client.table("accounts").select("id,username,pin_hash,role,status").ilike("username", pattern).limit(1).execute()
        if not result.data:
            return None
        account = result.data[0]
        vehicle = self.client.table("vehicles").select("id").eq("account_id", account["id"]).limit(1).execute()
        return {
            "id": str(account["id"]),
            "username": account["username"],
            "pin_hash": account["pin_hash"],
            "role": account.get("role") or "driver",
            "status": account.get("status") or "active",
            "vehicle_id": vehicle.data[0]["id"] if vehicle.data else None,
        }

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
        created = {**driver, "id": f"driver-{driver['username']}", "role": "driver"}
        if vehicle is not None:
            data["vehicles"].append(vehicle)
        data["drivers"].append(created)
        self._write_json(data)
        return created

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
            data = self._read_json()
            for index, current in enumerate(data["vehicles"]):
                if current["id"] == vehicle["id"]:
                    data["vehicles"][index] = vehicle
                    break
            self._write_json(data)
            return
        self.client.table("vehicles").update(self._vehicle_to_row(vehicle)).eq("id", vehicle["id"]).execute()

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

    @property
    def reports_supported(self) -> bool:
        return self.client is None

    def add_report(self, report: dict[str, Any], images: list[tuple[str, bytes]]) -> None:
        """Store a report (JSON mode only). Image files go to <uploads_dir>/<report id>/<index>.<ext>."""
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

    def list_reports(self, status: str = "all") -> list[dict[str, Any]]:
        reports = self._read_json().get("reports", [])
        selected = [item for item in reports if status == "all" or item["status"] == status]
        return list(reversed(selected))

    def get_report(self, report_id: str) -> dict[str, Any] | None:
        return next((item for item in self._read_json().get("reports", []) if item["id"] == report_id), None)

    def close_report(self, report_id: str) -> dict[str, Any] | None:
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
        if not self.data_file.exists() and self.seed_file is not None and self.seed_file.exists():
            self.data_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(self.seed_file, self.data_file)
        if not self.data_file.exists():
            raise HTTPException(status_code=500, detail="Backend data file is missing")
        try:
            return json.loads(self.data_file.read_text(encoding="utf-8"))
        except json.JSONDecodeError as error:
            raise HTTPException(status_code=500, detail="Backend data file is invalid") from error

    def _write_json(self, data: dict[str, Any]) -> None:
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
        }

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
