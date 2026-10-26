import json
import logging
import shutil
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from fastapi import HTTPException

from backend import auth, main
from backend.storage import Storage

SEED_FILE = main.SEED_FILE
LOCATION = {"latitude": 15.2, "longitude": 104.9, "accuracy": 5}


def login(client, username, pin):
    return client.post("/api/auth/driver", json={"username": username, "pin": pin})


def admin_headers():
    return {"Authorization": f"Bearer {auth.create_access_token('admin-default', None, 'admin')}"}


def credentials(token):
    from fastapi.security import HTTPAuthorizationCredentials

    return HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)


def test_seed_admin_has_hash_and_no_plain_pin():
    drivers = json.loads(SEED_FILE.read_text(encoding="utf-8"))["drivers"]
    admin = next(item for item in drivers if item["username"] == "admin")
    assert admin["role"] == "admin"
    assert admin["pin_hash"].startswith("$2")
    assert "pin" not in admin
    assert admin.get("vehicle_id") is None
    assert all("pin" not in item for item in drivers)


def test_admin_login_returns_role_and_no_vehicle(client):
    response = login(client, "admin", "9999")
    assert response.status_code == 200
    body = response.json()
    assert body["role"] == "admin"
    assert body["vehicle_id"] is None
    assert body["expires_in"] == 43200
    claims = jwt.decode(body["access_token"], main.JWT_SECRET, algorithms=["HS256"])
    assert claims["role"] == "admin"
    assert "vid" not in claims


def test_driver_login_returns_driver_role(client):
    body = login(client, "driver", "1234").json()
    assert body["role"] == "driver"
    assert body["vehicle_id"] == "M-01"


def test_register_cannot_create_admin_and_creates_driver_role(client):
    taken = client.post(
        "/api/auth/driver/register",
        json={"username": "Admin", "pin": "1234", "route_id": "M", "vehicle_id": "Z-09"},
    )
    assert taken.status_code == 409

    created = client.post(
        "/api/auth/driver/register",
        json={"username": "new_driver", "pin": "1234", "route_id": "M", "vehicle_id": "Z-01", "role": "admin"},
    )
    assert created.status_code == 200
    drivers = main.read_data()["drivers"]
    assert next(item for item in drivers if item["username"] == "new_driver")["role"] == "driver"
    assert any(item.get("vehicle_id") is None for item in drivers)


def test_admin_token_cannot_control_vehicles(client):
    headers = admin_headers()
    assert client.post("/api/vehicles/M-01/location", json=LOCATION, headers=headers).status_code == 403
    assert client.post("/api/vehicles/M-01/status", json={"status": "offline"}, headers=headers).status_code == 403


def test_token_without_role_claim_still_works_as_driver(client):
    legacy = jwt.encode(
        {"sub": "driver-demo", "vid": "M-01", "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
        main.JWT_SECRET,
        algorithm="HS256",
    )
    response = client.post("/api/vehicles/M-01/location", json=LOCATION, headers={"Authorization": f"Bearer {legacy}"})
    assert response.status_code == 200


def test_require_admin():
    with pytest.raises(HTTPException) as missing:
        auth.require_admin(None)
    assert missing.value.status_code == 401

    driver_token = auth.create_access_token("driver-demo", "M-01")
    with pytest.raises(HTTPException) as forbidden:
        auth.require_admin(credentials(driver_token))
    assert forbidden.value.status_code == 403
    assert forbidden.value.detail == "Admin access required"

    admin_token = auth.create_access_token("admin-default", None, "admin")
    assert auth.require_admin(credentials(admin_token)) == "admin-default"

    expired = jwt.encode(
        {"sub": "admin-default", "role": "admin", "exp": datetime.now(timezone.utc) - timedelta(minutes=1)},
        main.JWT_SECRET,
        algorithm="HS256",
    )
    with pytest.raises(HTTPException) as late:
        auth.require_admin(credentials(expired))
    assert late.value.status_code == 401


def test_admin_login_is_rate_limited_like_drivers(client):
    for _ in range(5):
        assert login(client, "admin", "0000").status_code == 401
    assert login(client, "admin", "0000").status_code == 429


def test_ensure_seed_admin_adds_missing_admin_once(tmp_path):
    seed = tmp_path / "seed.json"
    seed_admin = {"id": "admin-default", "username": "admin", "role": "admin", "vehicle_id": None, "pin_hash": "$2b$seed", "status": "active"}
    seed.write_text(json.dumps({"routes": [], "vehicles": [], "drivers": [seed_admin]}), encoding="utf-8")
    runtime = tmp_path / "runtime.json"
    driver = {"id": "driver-demo", "username": "driver", "vehicle_id": "M-01", "pin_hash": "x", "status": "active"}
    runtime.write_text(json.dumps({"routes": [], "vehicles": [], "drivers": [driver]}), encoding="utf-8")
    storage = Storage(runtime, seed)

    storage.ensure_seed_admin()
    storage.ensure_seed_admin()
    drivers = json.loads(runtime.read_text(encoding="utf-8"))["drivers"]
    assert drivers == [driver, seed_admin]

    drivers[1] = {**seed_admin, "username": "ADMIN", "pin_hash": "$2b$custom"}
    runtime.write_text(json.dumps({"routes": [], "vehicles": [], "drivers": drivers}), encoding="utf-8")
    storage.ensure_seed_admin()
    after = json.loads(runtime.read_text(encoding="utf-8"))["drivers"]
    assert len(after) == 2
    assert after[1]["pin_hash"] == "$2b$custom"


def test_admin_pin_env_replaces_hash_and_default_pin_warns(client, monkeypatch, caplog):
    monkeypatch.delenv("ADMIN_PIN", raising=False)
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        main.configure_admin_account()
    assert any("9999" in record.getMessage() for record in caplog.records)

    caplog.clear()
    monkeypatch.setenv("ADMIN_PIN", "246810")
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        main.configure_admin_account()
    assert not caplog.records
    assert login(client, "admin", "246810").status_code == 200
    assert login(client, "admin", "9999").status_code == 401


def test_invalid_admin_pin_env_is_ignored_without_leaking(client, monkeypatch, caplog):
    monkeypatch.setenv("ADMIN_PIN", "12ab")
    with caplog.at_level(logging.ERROR, logger="uvicorn.error"):
        main.configure_admin_account()
    assert any(record.levelno == logging.ERROR for record in caplog.records)
    assert not any("12ab" in record.getMessage() for record in caplog.records)
    assert login(client, "admin", "9999").status_code == 200


def test_supabase_registration_payload_has_no_role_column(client, monkeypatch):
    captured = {}
    monkeypatch.setattr(main.storage, "client", object())
    monkeypatch.setattr(main.storage, "read", lambda: {
        "routes": [{"id": "M"}],
        "vehicles": [{"id": "Z-01", "route_id": "M"}],
        "drivers": [],
    })
    monkeypatch.setattr(main.storage, "driver_exists", lambda username: False)
    monkeypatch.setattr(main.storage, "vehicle_driver_exists", lambda vehicle_id: False)

    def insert_driver(driver):
        captured.update(driver)
        return {**driver, "id": "uuid-1"}

    monkeypatch.setattr(main.storage, "insert_driver", insert_driver)
    response = client.post(
        "/api/auth/driver/register",
        json={"username": "sb_driver", "pin": "1234", "route_id": "M", "vehicle_id": "Z-01"},
    )
    assert response.status_code == 200
    assert "role" not in captured
    assert "id" not in captured
