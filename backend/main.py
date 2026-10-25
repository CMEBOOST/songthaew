from __future__ import annotations

import json
import os
import secrets
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from dotenv import load_dotenv
from pydantic import BaseModel, Field
import bcrypt
import jwt
from backend.storage import Storage

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = Path(__file__).resolve().parent / "data.json"
load_dotenv(Path(__file__).resolve().parent / ".env")
storage = Storage(DATA_FILE)

# Without JWT_SECRET a random key is used, so every restart logs all drivers out.
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
JWT_ALGORITHM = "HS256"
TOKEN_TTL = timedelta(hours=12)
bearer = HTTPBearer(auto_error=False)

app = FastAPI(title="Songthaew Live API", version="0.1.0")
# Local pages on any port are always allowed for development; deployed frontends go in CORS_ORIGINS.
cors_origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)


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


class LocationUpdate(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy: float | None = Field(default=None, ge=0)


class DriverLogin(BaseModel):
    username: str
    pin: str = Field(min_length=4, max_length=6, pattern="^[0-9]+$")


class DriverRegistration(BaseModel):
    username: str = Field(min_length=3, max_length=30, pattern="^[A-Za-z0-9_.-]+$")
    pin: str = Field(min_length=4, max_length=6, pattern="^[0-9]+$")
    vehicle_id: str = Field(min_length=1, max_length=30)
    route_id: str


class VehicleStatusUpdate(BaseModel):
    status: str = Field(pattern="^(running|offline)$")


class ConnectionManager:
    def __init__(self) -> None:
        self.connections: set[WebSocket] = set()

    async def broadcast(self, message: dict[str, Any]) -> None:
        disconnected: list[WebSocket] = []
        for connection in self.connections:
            try:
                await connection.send_json(message)
            except Exception:
                disconnected.append(connection)
        for connection in disconnected:
            self.connections.discard(connection)


manager = ConnectionManager()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def read_data() -> dict[str, Any]:
    return storage.read()


def write_data(data: dict[str, Any]) -> None:
    storage.write(data)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def reject_if_limited(retry_after: int) -> None:
    if retry_after:
        raise HTTPException(
            status_code=429,
            detail=f"พยายามมากเกินไป กรุณาลองใหม่ใน {retry_after} วินาที",
            headers={"Retry-After": str(retry_after)},
        )


def create_access_token(driver_id: str, vehicle_id: str) -> str:
    issued_at = datetime.now(timezone.utc)
    claims = {"sub": driver_id, "vid": vehicle_id, "iat": issued_at, "exp": issued_at + TOKEN_TTL}
    return jwt.encode(claims, JWT_SECRET, algorithm=JWT_ALGORITHM)


def require_vehicle_driver(
    vehicle_id: str,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> str:
    """Return the driver id when the bearer token belongs to the driver of this vehicle."""
    if credentials is None:
        raise HTTPException(status_code=401, detail="Missing access token", headers={"WWW-Authenticate": "Bearer"})
    try:
        claims = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.InvalidTokenError as error:
        raise HTTPException(status_code=401, detail="Invalid or expired access token", headers={"WWW-Authenticate": "Bearer"}) from error
    if claims.get("vid") != vehicle_id:
        raise HTTPException(status_code=403, detail="This token cannot control that vehicle")
    return str(claims["sub"])


def vehicle_connection_state(vehicle: dict[str, Any]) -> str:
    if vehicle["status"] == "offline":
        return "stopped"
    if not vehicle.get("last_updated"):
        return "demo"
    last_updated = datetime.fromisoformat(vehicle["last_updated"])
    age_seconds = (datetime.now(timezone.utc) - last_updated).total_seconds()
    return "online" if age_seconds <= 30 else "stale"


def public_vehicle(vehicle: dict[str, Any]) -> dict[str, Any]:
    return {**vehicle, "connection_state": vehicle_connection_state(vehicle)}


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


def route_endpoints(route: dict[str, Any]) -> tuple[list[float], list[float]]:
    path = route_geojson_path(route["outbound_file"])
    try:
        if path is None:
            raise OSError("route geometry file not found")
        geojson = json.loads(path.read_text(encoding="utf-8"))
        coordinates = geojson.get("geometry", {}).get("coordinates") or geojson["features"][0]["geometry"]["coordinates"]
        return [coordinates[0][1], coordinates[0][0]], [coordinates[-1][1], coordinates[-1][0]]
    except (KeyError, IndexError, OSError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=500, detail=f"Route geometry is invalid for {route['id']}") from error


def detect_direction(vehicle: dict[str, Any], route: dict[str, Any], latitude: float, longitude: float) -> str:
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


@app.get("/api/health")
def health() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "songthaew-live-api",
        "storage": "supabase" if storage.using_supabase else "json",
        "time": now(),
    }


@app.get("/api/routes")
def list_routes() -> list[dict[str, Any]]:
    return read_data()["routes"]


@app.get("/api/routes/{route_id}/geometry/{direction}")
def route_geometry(route_id: str, direction: Literal["outbound", "inbound"]) -> dict[str, Any]:
    route = next((item for item in read_data()["routes"] if item["id"] == route_id), None)
    if route is None:
        raise HTTPException(status_code=404, detail="Route not found")
    file_name = route.get(f"{direction}_file")
    path = route_geojson_path(file_name) if file_name else None
    if path is None:
        raise HTTPException(status_code=404, detail=f"Route has no {direction} geometry")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=500, detail=f"Route geometry is invalid for {route_id}") from error


@app.get("/api/vehicles")
def list_vehicles() -> list[dict[str, Any]]:
    vehicles = read_data()["vehicles"]
    return [
        {**vehicle, "connection_state": vehicle_connection_state(vehicle)}
        for vehicle in vehicles
    ]


@app.post("/api/vehicles/{vehicle_id}/location")
async def update_location(vehicle_id: str, update: LocationUpdate, driver_id: str = Depends(require_vehicle_driver)) -> dict[str, Any]:
    data = read_data()
    vehicle = next((item for item in data["vehicles"] if item["id"] == vehicle_id), None)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    route = next((item for item in data["routes"] if item["id"] == vehicle["route_id"]), None)
    if route is None:
        raise HTTPException(status_code=500, detail="Vehicle route is missing")
    vehicle["direction"] = detect_direction(vehicle, route, update.latitude, update.longitude)
    vehicle["location"] = update.model_dump()
    vehicle["status"] = "running"
    vehicle["last_updated"] = now()
    write_data(data)
    trip_id = storage.start_trip(vehicle_id, driver_id)
    storage.record_location(vehicle_id, update.model_dump(), trip_id)
    message = {"type": "vehicle.location_updated", "vehicle": public_vehicle(vehicle)}
    await manager.broadcast(message)
    return public_vehicle(vehicle)


@app.post("/api/vehicles/{vehicle_id}/status")
async def update_vehicle_status(vehicle_id: str, update: VehicleStatusUpdate, driver_id: str = Depends(require_vehicle_driver)) -> dict[str, Any]:
    data = read_data()
    vehicle = next((item for item in data["vehicles"] if item["id"] == vehicle_id), None)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    vehicle["status"] = update.status
    vehicle["last_updated"] = now()
    write_data(data)
    if update.status == "running":
        storage.start_trip(vehicle_id, driver_id)
    else:
        storage.stop_trips(vehicle_id, driver_id)
    await manager.broadcast({"type": "vehicle.status_updated", "vehicle": public_vehicle(vehicle)})
    return public_vehicle(vehicle)


@app.post("/api/auth/driver/register")
def register_driver(registration: DriverRegistration, request: Request) -> dict[str, str]:
    ip = client_ip(request)
    reject_if_limited(registrations_by_ip.retry_after(ip))
    registrations_by_ip.record(ip)
    data = read_data()
    if storage.driver_exists(registration.username):
        raise HTTPException(status_code=409, detail="ชื่อผู้ใช้นี้ถูกใช้แล้ว")
    route = next((item for item in data["routes"] if item["id"] == registration.route_id), None)
    if route is None:
        raise HTTPException(status_code=404, detail="ไม่พบสายรถที่เลือก")
    if storage.vehicle_driver_exists(registration.vehicle_id):
        raise HTTPException(status_code=409, detail="รถคันนี้มีคนขับลงทะเบียนแล้ว")
    vehicle = next((item for item in data["vehicles"] if item["id"].lower() == registration.vehicle_id.lower()), None)
    if vehicle is None:
        vehicle = {
            "id": registration.vehicle_id,
            "route_id": registration.route_id,
            "direction": "outbound",
            "status": "offline",
            "location": None,
            "last_updated": None,
        }
        storage.insert_vehicle(vehicle)
    elif vehicle["route_id"] != registration.route_id:
        raise HTTPException(status_code=409, detail="รหัสรถนี้มีอยู่แล้วในสายอื่น")
    driver = {
        "username": registration.username,
        "pin_hash": bcrypt.hashpw(registration.pin.encode(), bcrypt.gensalt()).decode(),
        "vehicle_id": registration.vehicle_id,
        "status": "active",
    }
    if not storage.using_supabase:
        driver["id"] = f"driver-{registration.username}"
    created = storage.insert_driver(driver)
    return {"driver_id": str(created["id"]), "vehicle_id": vehicle["id"], "route_id": route["id"]}


@app.post("/api/auth/driver")
def driver_login(credentials: DriverLogin, request: Request) -> dict[str, str]:
    ip = client_ip(request)
    username = credentials.username.lower()
    reject_if_limited(max(login_failures_by_ip.retry_after(ip), login_failures_by_user.retry_after(username)))
    driver = storage.find_driver(credentials.username)
    valid_pin = False
    if driver is not None:
        if driver.get("pin_hash"):
            valid_pin = bcrypt.checkpw(credentials.pin.encode(), driver["pin_hash"].encode())
        else:
            valid_pin = driver.get("pin") == credentials.pin
    if not valid_pin:
        login_failures_by_ip.record(ip)
        login_failures_by_user.record(username)
        raise HTTPException(status_code=401, detail="Invalid driver credentials")
    login_failures_by_user.reset(username)
    return {
        "access_token": create_access_token(str(driver["id"]), driver["vehicle_id"]),
        "token_type": "bearer",
        "driver_id": str(driver["id"]),
        "vehicle_id": driver["vehicle_id"],
    }


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await websocket.accept()
    manager.connections.add(websocket)
    await websocket.send_json({"type": "connected", "time": now()})
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.connections.discard(websocket)
