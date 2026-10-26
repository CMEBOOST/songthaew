from __future__ import annotations

import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

# Without JWT_SECRET a random key is used, so every restart logs all drivers out.
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
JWT_ALGORITHM = "HS256"
TOKEN_TTL = timedelta(hours=12)
bearer = HTTPBearer(auto_error=False)


def create_access_token(driver_id: str, vehicle_id: str | None = None, role: str = "driver") -> str:
    issued_at = datetime.now(timezone.utc)
    claims = {"sub": driver_id, "role": role, "iat": issued_at, "exp": issued_at + TOKEN_TTL}
    if vehicle_id:
        claims["vid"] = vehicle_id
    return jwt.encode(claims, JWT_SECRET, algorithm=JWT_ALGORITHM)


def _decode_claims(credentials: HTTPAuthorizationCredentials | None) -> dict:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Missing access token", headers={"WWW-Authenticate": "Bearer"})
    try:
        return jwt.decode(credentials.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.InvalidTokenError as error:
        raise HTTPException(status_code=401, detail="Invalid or expired access token", headers={"WWW-Authenticate": "Bearer"}) from error


def require_vehicle_driver(
    vehicle_id: str,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> str:
    """Return the driver id when the bearer token belongs to the driver of this vehicle."""
    claims = _decode_claims(credentials)
    if claims.get("role", "driver") != "driver" or claims.get("vid") != vehicle_id:
        raise HTTPException(status_code=403, detail="This token cannot control that vehicle")
    return str(claims["sub"])


def require_admin(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str:
    """Return the account id when the bearer token belongs to an admin."""
    claims = _decode_claims(credentials)
    if claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return str(claims["sub"])
