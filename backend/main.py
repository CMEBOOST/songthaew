from __future__ import annotations

import asyncio
import logging
import os
import re
import uuid
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv

# Must run before importing backend.auth, which reads JWT_SECRET from the environment at import time.
load_dotenv(Path(__file__).resolve().parent / ".env")

import bcrypt  # noqa: E402
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse, Response  # noqa: E402
from fastapi.concurrency import run_in_threadpool  # noqa: E402

from backend.auth import (  # noqa: E402
    JWT_ALGORITHM,
    JWT_SECRET,
    TOKEN_TTL,
    bearer,
    configure_account_lookup,
    create_access_token,
    require_admin,
    require_vehicle_driver,
)
from backend.bodylimit import ReportBodyLimit  # noqa: E402
from backend.geometry import detect_direction, route_endpoints  # noqa: E402
from backend.landmarks import load_landmarks  # noqa: E402
from backend.ratelimit import (  # noqa: E402
    AttemptLimiter,
    client_ip,
    login_failures_by_ip,
    login_failures_by_user,
    registrations_by_ip,
    reject_if_limited,
    reports_by_ip,
    visits_by_ip,
)
from backend.realtime import ConnectionManager  # noqa: E402
from backend.reports import (  # noqa: E402
    IMAGE_CONTENT_TYPES,
    MAX_IMAGE_BYTES,
    MAX_IMAGES,
    MAX_MESSAGE_CHARS,
    MAX_USER_AGENT_CHARS,
    public_report,
    sniff_image_extension,
    strip_image_metadata,
)
from backend import admin_accounts  # noqa: E402
from backend.auth import invalidate_account  # noqa: E402
from backend.schemas import (  # noqa: E402
    DriverLogin,
    DriverRegistration,
    LocationUpdate,
    PinReset,
    SuspendRequest,
    VehicleAssign,
    VehicleStatusUpdate,
    VisitReport,
)
from backend.visits import is_bot, thai_day  # noqa: E402
from backend.storage import Storage, StorageConflict  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(__file__).resolve().parent / "data"
SEED_FILE = DATA_DIR / "seed.json"
LANDMARKS_FILE = DATA_DIR / "landmarks" / "landmarks.geojson"
RUNTIME_FILE = DATA_DIR / "runtime.json"
storage = Storage(RUNTIME_FILE, SEED_FILE, cache_seconds=60)
# Looked up through the module global on every call so a replaced storage (tests) is honoured.
configure_account_lookup(lambda account_id: storage.account_state(account_id))

# A running vehicle that sends nothing for this long is taken offline. The driver page sends a
# heartbeat every 10 s, so only a closed or suspended page goes silent this long.
AUTO_STOP_SECONDS = int(os.getenv("AUTO_STOP_SECONDS", "180"))
SWEEP_INTERVAL_SECONDS = 30
logger = logging.getLogger("uvicorn.error")


DEFAULT_ADMIN_PIN = "9999"
ADMIN_PIN_PATTERN = re.compile(r"^[0-9]{4,6}$")


def configure_admin_account() -> None:
    """Make sure the admin account exists and apply ADMIN_PIN."""
    admin_pin = os.environ.get("ADMIN_PIN")
    if storage.using_supabase:
        configure_supabase_admin(admin_pin)
        return
    storage.ensure_seed_admin()
    if admin_pin:
        if ADMIN_PIN_PATTERN.match(admin_pin):
            storage.set_account_pin_hash("admin", bcrypt.hashpw(admin_pin.encode(), bcrypt.gensalt()).decode())
        else:
            logger.error("ADMIN_PIN must be 4-6 digits; ignoring it and keeping the current admin PIN")
        return
    admin = storage.find_driver("admin")
    if admin is not None and admin.get("pin_hash") and bcrypt.checkpw(DEFAULT_ADMIN_PIN.encode(), admin["pin_hash"].encode()):
        logger.warning("The admin account still uses the default PIN %s; set ADMIN_PIN in backend/.env", DEFAULT_ADMIN_PIN)


def configure_supabase_admin(admin_pin: str | None) -> None:
    """Supabase has no default admin: one is created only from a valid ADMIN_PIN.

    ensure_admin_account never overwrites an existing admin, but when ADMIN_PIN is set and an admin
    exists, set_account_pin_hash replaces that admin's PIN (as in JSON mode). An account named
    "admin" that is not an admin is never touched.
    """
    found = storage.find_driver("admin")
    if found is not None and found.get("role") != "admin":
        logger.warning("An account named 'admin' exists but is not an admin; leaving it unchanged")
    admin_exists = found is not None and found.get("role") == "admin"
    if not admin_pin:
        if not admin_exists:
            logger.warning("No admin account exists; set ADMIN_PIN (4-6 digits) in backend/.env to create one")
        return
    if not ADMIN_PIN_PATTERN.match(admin_pin):
        logger.error("ADMIN_PIN must be 4-6 digits; ignoring it and keeping the current admin PIN")
        return
    pin_hash = bcrypt.hashpw(admin_pin.encode(), bcrypt.gensalt()).decode()
    if admin_exists:
        storage.set_account_pin_hash("admin", pin_hash, role="admin")
    elif found is None:
        storage.ensure_admin_account(pin_hash)


DEFAULT_LOCATION_RETENTION_DAYS = 30
DEFAULT_REPORT_RETENTION_DAYS = 90
DEFAULT_VISIT_RETENTION_DAYS = 180
DEFAULT_ADMIN_LOG_RETENTION_DAYS = 365
RETENTION_INTERVAL_SECONDS = 6 * 60 * 60


def retention_days(name: str, default: int) -> int:
    """Days to keep data, from the environment; 0 turns the cleanup off, anything unusable falls back to the default."""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        days = int(raw)
    except ValueError:
        days = -1
    if days < 0:
        logger.warning("%s must be a whole number of days (0 turns it off); using %d", name, default)
        return default
    return days


def retention_settings() -> tuple[int, int]:
    return (
        retention_days("LOCATION_RETENTION_DAYS", DEFAULT_LOCATION_RETENTION_DAYS),
        retention_days("REPORT_RETENTION_DAYS", DEFAULT_REPORT_RETENTION_DAYS),
    )


def visit_retention_days() -> int:
    days = retention_days("VISIT_RETENTION_DAYS", DEFAULT_VISIT_RETENTION_DAYS)
    return max(days, 30) if days else 0  # the admin summary looks back 30 days


def admin_log_retention_days() -> int:
    return retention_days("ADMIN_LOG_RETENTION_DAYS", DEFAULT_ADMIN_LOG_RETENTION_DAYS)


async def run_retention(now: datetime | None = None) -> dict[str, int]:
    """Delete GPS history and closed reports (with images) older than the configured number of days."""
    now = now or datetime.now(timezone.utc)
    location_days, report_days = retention_settings()
    result = {"locations": 0, "reports": 0}
    jobs = (("locations", location_days, storage.purge_old_locations), ("reports", report_days, storage.purge_closed_reports))
    for key, days, purge in jobs:
        if days <= 0:
            continue
        try:
            result[key] = await asyncio.to_thread(purge, (now - timedelta(days=days)).isoformat())
        except Exception:
            logger.exception("Retention cleanup of %s failed", key)
    visit_days = visit_retention_days()
    result["visits"] = 0
    if visit_days > 0:
        try:
            result["visits"] = await asyncio.to_thread(storage.purge_old_visits, thai_day(now - timedelta(days=visit_days)))
        except Exception:
            logger.exception("Retention cleanup of visits failed")
    log_days = admin_log_retention_days()
    result["admin_log"] = 0
    if log_days > 0:
        try:
            result["admin_log"] = await asyncio.to_thread(storage.purge_old_admin_log, (now - timedelta(days=log_days)).isoformat())
        except Exception:
            logger.exception("Retention cleanup of the admin log failed")
    if any(result.values()):
        logger.info(
            "Retention cleanup removed %d location rows, %d closed reports, %d visit rows and %d admin log rows",
            result["locations"], result["reports"], result["visits"], result["admin_log"],
        )
    return result


async def retention_loop() -> None:
    await asyncio.sleep(60)  # let startup finish first
    while True:
        await run_retention()
        await asyncio.sleep(RETENTION_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(_: FastAPI):
    configure_admin_account()
    background = [asyncio.create_task(auto_stop_loop()), asyncio.create_task(retention_loop())]
    try:
        yield
    finally:
        for task in background:
            task.cancel()
        for task in background:
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(title="Songthaew Live API", version="0.1.0", lifespan=lifespan)
# Added before CORS so CORS wraps it and a 413 still carries the CORS headers.
app.add_middleware(ReportBodyLimit)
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
    shown = {key: value for key, value in vehicle.items() if key not in ("disabled", "disabled_at")}
    return {**shown, "connection_state": vehicle_connection_state(vehicle)}


async def sweep_expired_vehicles() -> list[str]:
    """Take running vehicles that stopped reporting offline, close their trips and tell clients."""
    stopped: list[str] = []
    for vehicle in storage.list_vehicles(include_disabled=False):
        age_seconds = seconds_since_update(vehicle)
        if vehicle["status"] != "running" or age_seconds is None or age_seconds <= AUTO_STOP_SECONDS:
            continue
        storage.set_vehicle_status(vehicle["id"], "offline")
        storage.stop_vehicle_trips(vehicle["id"])
        vehicle["status"] = "offline"
        vehicle["status_changed_at"] = now()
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
    return storage.list_routes()


@app.get("/api/landmarks")
def list_landmarks() -> list[dict[str, Any]]:
    return load_landmarks(LANDMARKS_FILE)


@app.get("/api/routes/{route_id}/geometry/{direction}")
def route_geometry(route_id: str, direction: Literal["outbound", "inbound"]) -> dict[str, Any]:
    if storage.get_route(route_id) is None:
        raise HTTPException(status_code=404, detail="Route not found")
    geometry = storage.route_geometry(route_id, direction)
    if geometry is None:
        raise HTTPException(status_code=404, detail=f"Route has no {direction} geometry")
    return geometry


@app.get("/api/vehicles")
def list_vehicles() -> list[dict[str, Any]]:
    return [public_vehicle(vehicle) for vehicle in storage.list_vehicles(include_disabled=False)]


def vehicle_disabled_response() -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": "รถคันนี้ถูกปิดใช้ ติดต่อผู้ดูแล", "code": "vehicle_disabled"})


@app.get("/api/vehicles/{vehicle_id}/self")
def vehicle_self(vehicle_id: str, driver_id: str = Depends(require_vehicle_driver)) -> dict[str, Any]:
    vehicle = storage.get_vehicle(vehicle_id)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return {key: vehicle[key] for key in ("id", "route_id", "direction", "status", "disabled")}


@app.post("/api/vehicles/{vehicle_id}/location")
async def update_location(vehicle_id: str, update: LocationUpdate, driver_id: str = Depends(require_vehicle_driver)) -> dict[str, Any]:
    vehicle = storage.get_vehicle(vehicle_id)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    if vehicle["disabled"]:
        return vehicle_disabled_response()
    route = storage.get_route(vehicle["route_id"])
    if route is None:
        raise HTTPException(status_code=500, detail="Vehicle route is missing")
    vehicle["direction"] = detect_direction(
        vehicle, route, update.latitude, update.longitude, geojson=storage.route_geometry(route["id"], "outbound")
    )
    vehicle["location"] = update.model_dump()
    if vehicle["status"] != "running":
        vehicle["status_changed_at"] = now()
    vehicle["status"] = "running"
    vehicle["last_updated"] = now()
    storage.update_vehicle(vehicle)
    trip_id = storage.start_trip(vehicle_id, driver_id)
    storage.record_location(vehicle_id, update.model_dump(), trip_id)
    message = {"type": "vehicle.location_updated", "vehicle": public_vehicle(vehicle)}
    await manager.broadcast(message)
    return public_vehicle(vehicle)


@app.post("/api/vehicles/{vehicle_id}/status")
async def update_vehicle_status(vehicle_id: str, update: VehicleStatusUpdate, driver_id: str = Depends(require_vehicle_driver)) -> dict[str, Any]:
    vehicle = storage.get_vehicle(vehicle_id)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    if vehicle["disabled"]:
        return vehicle_disabled_response()
    if vehicle["status"] != update.status:
        vehicle["status_changed_at"] = now()
    vehicle["status"] = update.status
    vehicle["last_updated"] = now()
    storage.update_vehicle(vehicle)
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
    if storage.driver_exists(registration.username):
        raise HTTPException(status_code=409, detail="ชื่อผู้ใช้นี้ถูกใช้แล้ว")
    route = storage.get_route(registration.route_id)
    if route is None:
        raise HTTPException(status_code=404, detail="ไม่พบสายรถที่เลือก")
    if storage.vehicle_driver_exists(registration.vehicle_id):
        raise HTTPException(status_code=409, detail="รถคันนี้มีคนขับลงทะเบียนแล้ว")
    vehicle = next((item for item in storage.list_vehicles() if item["id"].lower() == registration.vehicle_id.lower()), None)
    new_vehicle = None
    if vehicle is not None and vehicle["disabled"]:
        raise HTTPException(status_code=409, detail="รหัสรถนี้ถูกปิดใช้")
    if vehicle is None:
        vehicle = new_vehicle = {
            "id": registration.vehicle_id,
            "route_id": registration.route_id,
            "direction": "outbound",
            "status": "offline",
            "location": None,
            "last_updated": None,
        }
    elif vehicle["route_id"] != registration.route_id:
        raise HTTPException(status_code=409, detail="รหัสรถนี้มีอยู่แล้วในสายอื่น")
    driver = {
        "username": registration.username,
        "pin_hash": bcrypt.hashpw(registration.pin.encode(), bcrypt.gensalt()).decode(),
        # Supabase links by the stored vehicle id, so use its exact spelling; JSON keeps what was typed.
        "vehicle_id": vehicle["id"] if storage.using_supabase else registration.vehicle_id,
        "status": "pending",
        "created_vehicle": new_vehicle is not None,
    }
    try:
        created = storage.create_driver_account(driver, new_vehicle)
    except StorageConflict as conflict:
        message = "ชื่อผู้ใช้นี้ถูกใช้แล้ว" if str(conflict) == "username" else "รถคันนี้มีคนขับลงทะเบียนแล้ว"
        raise HTTPException(status_code=409, detail=message) from conflict
    return {"driver_id": str(created["id"]), "vehicle_id": vehicle["id"], "route_id": route["id"], "status": "pending"}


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
    # The PIN is checked first, so only someone who knows it learns that the account is waiting or suspended.
    status = driver.get("status") or "active"
    if status == "pending":
        return JSONResponse(status_code=403, content={"detail": "บัญชีรอการอนุมัติจากผู้ดูแล", "code": "account_pending"})
    if status != "active":
        note = driver.get("status_note")
        detail = f"บัญชีถูกระงับ: {note}" if note else "บัญชีถูกระงับ"
        return JSONResponse(status_code=403, content={"detail": detail, "code": "account_suspended"})
    storage.touch_login(credentials.username)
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


@app.post("/api/reports", status_code=201)
async def submit_report(
    request: Request,
    message: str = Form(""),
    route_id: str = Form(""),
    page: str = Form(""),
    images: list[UploadFile] = File(default=[]),
) -> dict[str, str]:
    ip = client_ip(request)
    reject_if_limited(reports_by_ip.retry_after(ip))
    reports_by_ip.record(ip)
    message = message.replace("\x00", "").strip()
    route_id = route_id.replace("\x00", "")
    page = page.replace("\x00", "")
    if not message:
        raise HTTPException(status_code=422, detail="กรุณากรอกรายละเอียดปัญหา")
    if len(message) > MAX_MESSAGE_CHARS:
        raise HTTPException(status_code=422, detail=f"ข้อความยาวเกิน {MAX_MESSAGE_CHARS} ตัวอักษร")
    images = [item for item in images if item.filename]
    if len(images) > MAX_IMAGES:
        raise HTTPException(status_code=422, detail=f"แนบรูปได้ไม่เกิน {MAX_IMAGES} รูป")
    stored_images: list[tuple[str, bytes]] = []
    for upload in images:
        content = await upload.read(MAX_IMAGE_BYTES + 1)
        if len(content) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="รูปแต่ละรูปต้องไม่เกิน 5 MB")
        extension = sniff_image_extension(content)
        if extension is None:
            raise HTTPException(status_code=422, detail="ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP")
        cleaned = await run_in_threadpool(strip_image_metadata, content, extension)
        if cleaned is None:
            raise HTTPException(status_code=422, detail="ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP")
        stored_images.append((extension, cleaned))
    report_id = uuid.uuid4().hex
    storage.add_report(
        {
            "id": report_id,
            "created_at": now(),
            "message": message,
            "status": "new",
            "closed_at": None,
            "route_id": route_id[:100],
            "page": page[:200],
            "user_agent": request.headers.get("user-agent", "")[:MAX_USER_AGENT_CHARS],
        },
        stored_images,
    )
    return {"id": report_id}


@app.post("/api/visits", status_code=204)
async def record_visit(body: VisitReport, request: Request) -> Response:
    ip = client_ip(request)
    reject_if_limited(visits_by_ip.retry_after(ip))
    visits_by_ip.record(ip)
    if is_bot(request.headers.get("user-agent")):
        return Response(status_code=204)
    try:
        await asyncio.to_thread(storage.record_visit, thai_day(datetime.now(timezone.utc)), body.visitor_id.lower())
    except Exception:
        logger.exception("Recording a visit failed")
        raise HTTPException(status_code=503, detail="Service unavailable")
    return Response(status_code=204)


@app.get("/api/admin/visits")
async def admin_visits(_admin: str = Depends(require_admin)) -> dict[str, Any]:
    return await asyncio.to_thread(storage.visit_summary, thai_day(datetime.now(timezone.utc)))


@app.get("/api/admin/log")
async def admin_log(limit: int = 20, _admin: str = Depends(require_admin)) -> list[dict[str, Any]]:
    return await asyncio.to_thread(storage.list_admin_log, min(max(limit, 1), 50))


NOT_A_DRIVER = "ไม่พบบัญชีคนขับ"


def write_admin_log(admin_id: str, action: str, target: str, detail: dict[str, Any] | None = None) -> None:
    """Record an admin action; a failure is logged and never fails the action itself."""
    try:
        storage.append_admin_log(admin_id, action, target, detail)
    except Exception:
        logger.warning("Could not write the admin log entry %s for %s", action, target, exc_info=True)


def load_driver_account(account_id: str) -> dict[str, Any]:
    account = storage.get_account(account_id)
    if account is None or account.get("role") != "driver":
        raise HTTPException(status_code=404, detail=NOT_A_DRIVER)
    return account


def require_status(action: str, account: dict[str, Any]) -> None:
    required, _ = admin_accounts.TRANSITIONS[action]
    if account["status"] != required:
        raise HTTPException(status_code=409, detail=admin_accounts.conflict_message(account["status"]))


def driver_view(account_id: str) -> dict[str, Any]:
    """The account as the admin list shows it (never the PIN hash)."""
    item = next((item for item in storage.list_driver_accounts() if item["id"] == account_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail=NOT_A_DRIVER)
    return item


def stop_running_vehicle(vehicle_id: str | None) -> dict[str, Any] | None:
    """Take a running vehicle offline and close its trips; returns the vehicle when it was running."""
    if not vehicle_id:
        return None
    vehicle = storage.get_vehicle(vehicle_id)
    if vehicle is None or vehicle["status"] != "running":
        return None
    storage.set_vehicle_status(vehicle_id, "offline")
    storage.stop_vehicle_trips(vehicle_id)
    vehicle["status"] = "offline"
    vehicle["status_changed_at"] = now()
    return vehicle


async def announce_offline(vehicle: dict[str, Any] | None) -> None:
    if vehicle is not None:
        await manager.broadcast({"type": "vehicle.status_updated", "vehicle": public_vehicle(vehicle)})


@app.get("/api/admin/drivers")
async def admin_list_drivers(
    status: Literal["pending", "active", "inactive"] | None = None,
    _admin: str = Depends(require_admin),
) -> list[dict[str, Any]]:
    return await asyncio.to_thread(storage.list_driver_accounts, status)


def change_status(admin_id: str, account_id: str, action: str, note: str | None = None) -> dict[str, Any] | None:
    """Move a driver account to the status `action` leads to; returns a vehicle taken offline, if any."""
    account = load_driver_account(account_id)
    require_status(action, account)
    required, new_status = admin_accounts.TRANSITIONS[action]
    # The guard makes the change atomic: of two simultaneous identical requests only one succeeds.
    if not storage.set_account_status(account_id, new_status, note, expected=required):
        current = storage.get_account(account_id)
        if current is None:
            raise HTTPException(status_code=404, detail=NOT_A_DRIVER)
        raise HTTPException(status_code=409, detail=admin_accounts.conflict_message(current["status"]))
    # Drop the cached answer first, so a ping arriving while the vehicle is stopped is refused.
    invalidate_account(account_id)
    stopped = stop_running_vehicle(account["vehicle_id"]) if new_status == "inactive" else None
    detail = {"reason": note} if action == "suspend" else None
    write_admin_log(admin_id, f"driver.{action}", account["username"], detail)
    return stopped


@app.post("/api/admin/drivers/{account_id}/approve")
async def admin_approve_driver(account_id: str, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    await asyncio.to_thread(change_status, admin_id, account_id, "approve")
    return await asyncio.to_thread(driver_view, account_id)


@app.post("/api/admin/drivers/{account_id}/reactivate")
async def admin_reactivate_driver(account_id: str, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    await asyncio.to_thread(change_status, admin_id, account_id, "reactivate")
    return await asyncio.to_thread(driver_view, account_id)


@app.post("/api/admin/drivers/{account_id}/suspend")
async def admin_suspend_driver(account_id: str, body: SuspendRequest, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    stopped = await asyncio.to_thread(change_status, admin_id, account_id, "suspend", body.reason)
    await announce_offline(stopped)  # before building the view, which can fail if the account vanished meanwhile
    return await asyncio.to_thread(driver_view, account_id)


def reject_driver(admin_id: str, account_id: str) -> dict[str, Any]:
    account = load_driver_account(account_id)
    require_status("reject", account)
    try:
        result = storage.reject_pending_account(account_id)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=NOT_A_DRIVER) from error
    except StorageConflict as conflict:
        current = storage.get_account(account_id)
        status = current["status"] if current else account["status"]
        raise HTTPException(status_code=409, detail=admin_accounts.conflict_message(status)) from conflict
    invalidate_account(account_id)
    write_admin_log(admin_id, "driver.reject", result["username"], {
        "vehicle_id": result["vehicle_id"], "vehicle_deleted": result["vehicle_deleted"],
    })
    return result


@app.post("/api/admin/drivers/{account_id}/reject")
async def admin_reject_driver(account_id: str, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    return await asyncio.to_thread(reject_driver, admin_id, account_id)


def change_vehicle(admin_id: str, account_id: str, vehicle_id: str) -> dict[str, Any] | None:
    account = load_driver_account(account_id)
    if account["status"] not in admin_accounts.VEHICLE_CHANGE_STATUSES:
        raise HTTPException(status_code=409, detail=admin_accounts.conflict_message(account["status"]))
    previous = account["vehicle_id"]
    try:
        new_id = storage.assign_vehicle(account_id, vehicle_id)
    except StorageConflict as conflict:
        message = "รถคันนี้ถูกปิดใช้" if str(conflict) == "disabled" else "รถคันนี้มีคนขับลงทะเบียนแล้ว"
        raise HTTPException(status_code=409, detail=message) from conflict
    except LookupError as error:
        # The account was verified above, so what is missing now is the vehicle.
        raise HTTPException(status_code=404, detail="ไม่พบรถ") from error
    if new_id == previous:
        return None  # nothing changed: no cache drop, no log row
    invalidate_account(account_id)  # before stopping the old vehicle, so a late ping is refused
    stopped = stop_running_vehicle(previous)
    write_admin_log(admin_id, "driver.vehicle", account["username"], {"from": previous, "to": new_id})
    return stopped


@app.post("/api/admin/drivers/{account_id}/vehicle")
async def admin_change_driver_vehicle(account_id: str, body: VehicleAssign, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    stopped = await asyncio.to_thread(change_vehicle, admin_id, account_id, body.vehicle_id)
    await announce_offline(stopped)
    return await asyncio.to_thread(driver_view, account_id)


def reset_pin(admin_id: str, account_id: str, pin: str) -> dict[str, Any]:
    account = load_driver_account(account_id)
    pin_hash = bcrypt.hashpw(pin.encode(), bcrypt.gensalt()).decode()
    storage.set_account_pin_hash(account["username"], pin_hash, role="driver")
    invalidate_account(account_id)
    write_admin_log(admin_id, "driver.pin", account["username"])
    return driver_view(account_id)


@app.post("/api/admin/drivers/{account_id}/pin")
async def admin_reset_driver_pin(account_id: str, body: PinReset, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    return await asyncio.to_thread(reset_pin, admin_id, account_id, body.pin)


NOT_A_VEHICLE = "ไม่พบรถ"
NEEDS_MIGRATION_005 = "ยังไม่ได้รัน migration 005 ในฐานข้อมูล (ต้องรันก่อนจึงจะปิดใช้รถได้)"


def vehicle_state_label(disabled: bool) -> str:
    return "ปิดใช้" if disabled else "ใช้งานอยู่"


def admin_vehicle(item: dict[str, Any]) -> dict[str, Any]:
    """A vehicle as the admin list shows it: the disabled flag stays visible, plus the linked driver."""
    return {
        "id": item["id"],
        "route_id": item["route_id"],
        "direction": item["direction"],
        "status": item["status"],
        "connection_state": vehicle_connection_state(item),
        "last_updated": item.get("last_updated"),
        "disabled": bool(item.get("disabled")),
        "disabled_at": item.get("disabled_at"),
        "driver": item.get("driver"),
    }


def vehicle_view(vehicle_id: str) -> dict[str, Any]:
    item = next((item for item in storage.list_vehicles_with_drivers() if item["id"] == vehicle_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail=NOT_A_VEHICLE)
    return admin_vehicle(item)


@app.get("/api/admin/vehicles")
async def admin_list_vehicles(
    state: Literal["all", "active", "disabled"] = "all",
    _admin: str = Depends(require_admin),
) -> list[dict[str, Any]]:
    items = await asyncio.to_thread(storage.list_vehicles_with_drivers)
    shown = [admin_vehicle(item) for item in items]
    if state == "active":
        return [item for item in shown if not item["disabled"]]
    if state == "disabled":
        return [item for item in shown if item["disabled"]]
    return shown


def vehicle_driver_name(vehicle_id: str) -> str | None:
    """The username linked to the vehicle; a failed lookup is logged and never fails the action."""
    try:
        item = next((item for item in storage.list_vehicles_with_drivers() if item["id"] == vehicle_id), None)
    except Exception:
        logger.warning("Could not look up the driver of vehicle %s for the admin log", vehicle_id, exc_info=True)
        return None
    return item["driver"]["username"] if item and item.get("driver") else None


def switch_vehicle(admin_id: str, vehicle_id: str, disable: bool) -> tuple[dict[str, Any] | None, Any]:
    """Disable or enable a vehicle; returns the vehicle taken offline (if it was running) and the log writer to call afterwards."""
    try:
        # The guard makes the change atomic: of two simultaneous identical requests only one succeeds.
        changed = storage.set_vehicle_disabled(vehicle_id, disable, expected=not disable)
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=NEEDS_MIGRATION_005) from error
    if not changed:
        current = storage.get_vehicle(vehicle_id)
        if current is None:
            raise HTTPException(status_code=404, detail=NOT_A_VEHICLE)
        raise HTTPException(
            status_code=409,
            detail=f"รถนี้อยู่ในสถานะ {vehicle_state_label(bool(current['disabled']))} ทำรายการนี้ไม่ได้",
        )
    if disable:
        stopped = stop_running_vehicle(vehicle_id)  # checks the status itself
        return stopped, lambda: write_admin_log(
            admin_id, "vehicle.disable", vehicle_id, {"driver": vehicle_driver_name(vehicle_id), "was_running": stopped is not None},
        )
    # A late GPS ping may have set the vehicle running while it was disabled: start from a clean offline state.
    storage.set_vehicle_status(vehicle_id, "offline")
    storage.stop_vehicle_trips(vehicle_id)
    write_admin_log(admin_id, "vehicle.enable", vehicle_id, {"driver": vehicle_driver_name(vehicle_id)})
    return None, lambda: None


@app.post("/api/admin/vehicles/{vehicle_id}/disable")
async def admin_disable_vehicle(vehicle_id: str, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    stopped, finish = await asyncio.to_thread(switch_vehicle, admin_id, vehicle_id, True)
    await announce_offline(stopped)
    await asyncio.to_thread(finish)  # before building the view, which can fail if the vehicle vanished meanwhile
    return await asyncio.to_thread(vehicle_view, vehicle_id)


@app.post("/api/admin/vehicles/{vehicle_id}/enable")
async def admin_enable_vehicle(vehicle_id: str, admin_id: str = Depends(require_admin)) -> dict[str, Any]:
    await asyncio.to_thread(switch_vehicle, admin_id, vehicle_id, False)
    return await asyncio.to_thread(vehicle_view, vehicle_id)


@app.get("/api/reports")
def list_reports(
    status: Literal["new", "closed", "all"] = "all",
    _admin: str = Depends(require_admin),
) -> list[dict[str, Any]]:
    return [public_report(item) for item in storage.list_reports(status)]


@app.post("/api/reports/{report_id}/close")
async def close_report(report_id: str, _admin: str = Depends(require_admin)) -> dict[str, Any]:
    report = storage.close_report(report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    return public_report(report)


@app.get("/api/reports/{report_id}/images/{index}")
def report_image(report_id: str, index: int, _admin: str = Depends(require_admin)) -> Response:
    image = storage.report_image(report_id, index)
    if image is None:
        raise HTTPException(status_code=404, detail="Image not found")
    extension, content = image
    return Response(
        content=content,
        media_type=IMAGE_CONTENT_TYPES[extension],
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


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
