"""Idempotent seed of routes, route paths and vehicles into Supabase.

Run: python -m backend.seed_supabase  (needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from backend.geometry import route_geojson_path

SEED_FILE = Path(__file__).resolve().parent / "data" / "seed.json"
DIRECTIONS = (("outbound", "outbound_file"), ("inbound", "inbound_file"))


def seed_supabase(client: Any, seed_file: Path = SEED_FILE) -> dict[str, int]:
    seed = json.loads(Path(seed_file).read_text(encoding="utf-8"))

    routes = [
        {
            "id": route["id"],
            "name": route["name"],
            "label": route["label"],
            "color": route["color"],
            "origin_name": route.get("origin_name"),
            "destination_name": route.get("destination_name"),
        }
        for route in seed.get("routes", [])
    ]
    if routes:
        client.table("routes").upsert(routes, on_conflict="id").execute()

    paths: list[dict[str, Any]] = []
    for route in seed.get("routes", []):
        for direction, key in DIRECTIONS:
            file_name = route.get(key)
            path = route_geojson_path(file_name) if file_name else None
            if path is None:
                continue
            paths.append(
                {
                    "route_id": route["id"],
                    "direction": direction,
                    "geojson": json.loads(path.read_text(encoding="utf-8")),
                }
            )
    if paths:
        client.table("route_paths").upsert(paths, on_conflict="route_id,direction").execute()

    # Vehicles are insert-only so a re-seed never resets live status, location, account or timestamps.
    vehicles = seed.get("vehicles", [])
    existing = {str(row["id"]).lower() for row in client.table("vehicles").select("id").execute().data}
    new_rows = [
        {
            "id": vehicle["id"],
            "route_id": vehicle["route_id"],
            "direction": vehicle.get("direction") or "outbound",
            "status": "offline",
        }
        for vehicle in vehicles
        if str(vehicle["id"]).lower() not in existing
    ]
    if new_rows:
        client.table("vehicles").insert(new_rows).execute()

    return {"routes": len(routes), "route_paths": len(paths), "vehicles": len(vehicles)}


def main() -> int:
    load_dotenv(Path(__file__).resolve().parent / ".env")
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        print("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.", file=sys.stderr)
        return 1
    from supabase import create_client

    counts = seed_supabase(create_client(url, key))
    print(", ".join(f"{name}={count}" for name, count in counts.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
