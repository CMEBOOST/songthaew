from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from fastapi import HTTPException

try:
    from supabase import Client, create_client
except ImportError:  # Supabase remains optional until the migration is enabled.
    Client = Any  # type: ignore[assignment,misc]
    create_client = None


class Storage:
    def __init__(self, data_file: Path) -> None:
        self.data_file = data_file
        self.client: Client | None = self._create_client()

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
        routes = self.client.table("routes").select("*").execute().data or []
        vehicles = self.client.table("vehicles").select("*").execute().data or []
        drivers = self.client.table("drivers").select("id,username,vehicle_id,status,created_at").execute().data or []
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

    def _read_json(self) -> dict[str, Any]:
        if not self.data_file.exists():
            raise HTTPException(status_code=500, detail="Backend data file is missing")
        try:
            return json.loads(self.data_file.read_text(encoding="utf-8"))
        except json.JSONDecodeError as error:
            raise HTTPException(status_code=500, detail="Backend data file is invalid") from error

    def _write_json(self, data: dict[str, Any]) -> None:
        self.data_file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    @staticmethod
    def _route_from_row(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "label": row["label"],
            "color": row["color"],
            "outbound_file": row["outbound_file"],
            "inbound_file": row.get("inbound_file"),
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
            "last_updated": row.get("last_updated"),
        }

    @staticmethod
    def _vehicle_to_row(vehicle: dict[str, Any]) -> dict[str, Any]:
        location = vehicle.get("location") or {}
        return {
            "direction": vehicle["direction"],
            "status": vehicle["status"],
            "current_latitude": location.get("latitude"),
            "current_longitude": location.get("longitude"),
            "current_accuracy": location.get("accuracy"),
            "last_updated": vehicle.get("last_updated"),
        }
