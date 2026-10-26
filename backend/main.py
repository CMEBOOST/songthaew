from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv

# Must run before importing backend.auth, which reads JWT_SECRET from the environment at import time.
load_dotenv(Path(__file__).resolve().parent / ".env")

import bcrypt  # noqa: E402
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from backend.auth import (  # noqa: E402
    JWT_ALGORITHM,
    JWT_SECRET,
    TOKEN_TTL,
    bearer,
    create_access_token,
    require_vehicle_driver,
)
from backend.geometry import ROUTES_DIR, detect_direction, distance_km, route_endpoints, route_geojson_path  # noqa: E402
from backend.ratelimit import (  # noqa: E402
    AttemptLimiter,
    client_ip,
    login_failures_by_ip,
    login_failures_by_user,
    registrations_by_ip,
    reject_if_limited,
)
from backend.realtime import ConnectionManager  # noqa: E402
from backend.schemas import DriverLogin, DriverRegistration, LocationUpdate, VehicleStatusUpdate  # noqa: E402
from backend.storage import Storage  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(__file__).resolve().parent / "data"
SEED_FILE = DATA_DIR / "seed.json"
RUNTIME_FILE = DATA_DIR / "runtime.json"
storage = Storage(RUNTIME_FILE, SEED_FILE)

# A running vehicle that sends nothing for this long is taken offline. The driver page sends a
# heartbeat every 10 s, so only a closed or suspended page goes silent this long.
AUTO_STOP_SECONDS = int(os.getenv("AUTO_STOP_SECONDS", "180"))
SWEEP_INTERVAL_SECONDS = 30
logger = logging.getLogger("uvicorn.error")


DEFAULT_ADMIN_PIN = "9999"
ADMIN_PIN_PATTERN = re.compile(r"^[0-9]{4,6}$")


def configure_admin_account() -> None:
    """Make sure the admin account exists and apply ADMIN_PIN (JSON mode only)."""
    if storage.using_supabase:
        return
    storage.ensure_seed_admin()
    admin_pin = os.environ.get("ADMIN_PIN")
    if admin_pin:
        if ADMIN_PIN_PATTERN.match(admin_pin):
            storage.set_account_pin_hash("admin", bcrypt.hashpw(admin_pin.encode(), bcrypt.gensalt()).decode())
        else:
            logger.error("ADMIN_PIN must be 4-6 digits; ignoring it and keeping the current admin PIN")
        return
    admin = storage.find_driver("admin")
    if admin is not None and admin.get("pin_hash") and bcrypt.checkpw(DEFAULT_ADMIN_PIN.encode(), admin["pin_hash"].encode()):
        logger.warning("The admin account still uses the default PIN %s; set ADMIN_PIN in backend/.env", DEFAULT_ADMIN_PIN)


@asynccontextmanager
async def lifespan(_: FastAPI):
    configure_admin_account()
    sweeper = asyncio.create_task(auto_stop_loop())
    try:
        yield
    finally:
        sweeper.cancel()
        with suppress(asyncio.CancelledError):
            await sweeper


app = FastAPI(title="Songthaew Live API", version="0.1.0", lifespan=lifespan)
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


manager = ConnectionManager()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def read_data() -> dict[str, Any]:
    return storage.read()


def write_data(data: dict[str, Any]) -> None:
    storage.write(data)


def seconds_since_update(vehicle: dict[str, Any]) -> float | None:
    if not vehicle.get("last_updated"):
        return None
    return (datetime.now(timezone.utc) - datetime.fromisoformat(vehicle["last_updated"])).total_seconds()


def vehicle_connection_state(vehicle: dict[str, Any]) -> str:
    if vehicle["status"] == "offline":
        return "stopped"
    age_seconds = seconds_since_update(vehicle)
    if age_seconds is None:
        return "demo"
    if age_seconds > AUTO_STOP_SECONDS:
        return "stopped"
    return "online" if age_seconds <= 30 else "stale"


def public_vehicle(vehicle: dict[str, Any]) -> dict[str, Any]:
    return {**vehicle, "connection_state": vehicle_connection_state(vehicle)}


async def sweep_expired_vehicles() -> list[str]:
    """Take running vehicles that stopped reporting offline, close their trips and tell clients."""
    stopped: list[str] = []
    for vehicle in read_data()["vehicles"]:
        age_seconds = seconds_since_update(vehicle)
        if vehicle["status"] != "running" or age_seconds is None or age_seconds <= AUTO_STOP_SECONDS:
            continue
        storage.set_vehicle_status(vehicle["id"], "offline")
        storage.stop_vehicle_trips(vehicle["id"])
        vehicle["status"] = "offline"
        await manager.broadcast({"type": "vehicle.status_updated", "vehicle": public_vehicle(vehicle)})
        stopped.append(vehicle["id"])
    return stopped


async def auto_stop_loop() -> None:
    while True:
        try:
            await sweep_expired_vehicles()
        except Exception:
            logger.exception("Auto-stop sweep failed")
        await asyncio.sleep(SWEEP_INTERVAL_SECONDS)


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
        "role": "driver",
        "vehicle_id": registration.vehicle_id,
        "status": "active",
    }
    if not storage.using_supabase:
        driver["id"] = f"driver-{registration.username}"
    created = storage.insert_driver(driver)
    return {"driver_id": str(created["id"]), "vehicle_id": vehicle["id"], "route_id": route["id"]}


@app.post("/api/auth/driver")
def driver_login(credentials: DriverLogin, request: Request) -> dict[str, Any]:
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
    role = driver.get("role", "driver")
    vehicle_id = driver.get("vehicle_id")
    return {
        "access_token": create_access_token(str(driver["id"]), vehicle_id, role),
        "token_type": "bearer",
        "driver_id": str(driver["id"]),
        "vehicle_id": vehicle_id,
        "role": role,
        "expires_in": int(TOKEN_TTL.total_seconds()),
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
