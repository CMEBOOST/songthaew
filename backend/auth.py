from __future__ import annotations

import logging
import os
import secrets
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

# Without JWT_SECRET a random key is used, so every restart logs all drivers out.
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
JWT_ALGORITHM = "HS256"
TOKEN_TTL = timedelta(hours=12)
bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger("uvicorn.error")

# A token stays valid until it expires, so every protected request also checks that the account still exists, is
# active and still has the same role and vehicle. The answer is cached briefly so GPS pings do not each hit the database.
ACCOUNT_CACHE_SECONDS = 30
ACCOUNT_CACHE_MAX_ENTRIES = 1000
AccountLookup = Callable[[str], "dict[str, Any] | None"]
_account_lookup: AccountLookup | None = None
_account_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}


def configure_account_lookup(lookup: AccountLookup | None) -> None:
    """Set the function that returns {"status", "role", "vehicle_id"} for an account id, or None when it does not exist."""
    global _account_lookup
    _account_lookup = lookup
    _account_cache.clear()


def clear_account_cache() -> None:
    _account_cache.clear()


def invalidate_account(account_id: str) -> None:
    """Forget the cached state of one account so its next request re-reads the database."""
    _account_cache.pop(str(account_id), None)


def _check_account(claims: dict) -> None:
    if _account_lookup is None:
        return
    account_id = str(claims["sub"])
    now = time.monotonic()
    cached = _account_cache.get(account_id)
    if cached is not None and cached[0] > now:
        state = cached[1]
    else:
        try:
            state = _account_lookup(account_id)
        except Exception as error:
            logger.exception("Could not check the account of an access token")
            raise HTTPException(status_code=503, detail="Cannot verify the account right now") from error
        if len(_account_cache) >= ACCOUNT_CACHE_MAX_ENTRIES:
            _account_cache.clear()
        _account_cache[account_id] = (now + ACCOUNT_CACHE_SECONDS, state)
    unauthorized = {"WWW-Authenticate": "Bearer"}
    if state is None or state.get("status") != "active":
        raise HTTPException(status_code=401, detail="This account is no longer active", headers=unauthorized)
    if state.get("role") != claims.get("role", "driver"):
        raise HTTPException(status_code=401, detail="Access token is out of date, sign in again", headers=unauthorized)
    if claims.get("role", "driver") == "driver" and state.get("vehicle_id") != claims.get("vid"):
        raise HTTPException(status_code=401, detail="Access token is out of date, sign in again", headers=unauthorized)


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
    _check_account(claims)
    return str(claims["sub"])


def require_admin(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str:
    """Return the account id when the bearer token belongs to an admin."""
    claims = _decode_claims(credentials)
    if claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    _check_account(claims)
    return str(claims["sub"])
