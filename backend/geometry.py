from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import HTTPException


def distance_km(latitude: float, longitude: float, point: list[float]) -> float:
    latitude_scale = 110.57
    longitude_scale = 111.32
    dx = (longitude - point[1]) * longitude_scale
    dy = (latitude - point[0]) * latitude_scale
    return (dx * dx + dy * dy) ** 0.5


ROUTES_DIR = Path(__file__).resolve().parent / "data" / "routes"


def route_geojson_path(file_name: str) -> Path | None:
    name = Path(file_name).name
    if not name:
        return None
    path = ROUTES_DIR / name
    return path if path.is_file() else None


def endpoints_from_geojson(geojson: dict[str, Any]) -> tuple[list[float], list[float]]:
    coordinates = geojson.get("geometry", {}).get("coordinates") or geojson["features"][0]["geometry"]["coordinates"]
    return [coordinates[0][1], coordinates[0][0]], [coordinates[-1][1], coordinates[-1][0]]


def route_endpoints(route: dict[str, Any]) -> tuple[list[float], list[float]]:
    file_name = route.get("outbound_file")
    path = route_geojson_path(file_name) if file_name else None
    try:
        if path is None:
            raise OSError("route geometry file not found")
        geojson = json.loads(path.read_text(encoding="utf-8"))
        return endpoints_from_geojson(geojson)
    except (KeyError, IndexError, OSError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=500, detail=f"Route geometry is invalid for {route['id']}") from error


def detect_direction(vehicle: dict[str, Any], route: dict[str, Any], latitude: float, longitude: float, geojson: dict[str, Any] | None = None) -> str:
    if geojson is not None:
        try:
            start, end = endpoints_from_geojson(geojson)
        except (KeyError, IndexError, TypeError, AttributeError) as error:
            raise HTTPException(status_code=500, detail=f"Route geometry is invalid for {route['id']}") from error
    else:
        start, end = route_endpoints(route)
    distance_to_start = distance_km(latitude, longitude, start)
    distance_to_end = distance_km(latitude, longitude, end)
    current = vehicle.get("direction")
    if not current:
        return "outbound" if distance_to_start <= distance_to_end else "inbound"
    if current == "outbound" and distance_to_end <= 0.3:
        return "inbound"
    if current == "inbound" and distance_to_start <= 0.3:
        return "outbound"
    return current
