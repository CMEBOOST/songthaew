from __future__ import annotations

from pydantic import BaseModel, Field, field_validator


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
    vehicle_id: str = Field(min_length=1, max_length=30, pattern=r"^[^\x00-\x1f\x7f]+$")
    route_id: str


class VehicleStatusUpdate(BaseModel):
    status: str = Field(pattern="^(running|offline)$")


class VisitReport(BaseModel):
    visitor_id: str = Field(pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class SuspendRequest(BaseModel):
    reason: str = Field(min_length=1, max_length=200)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("reason must not be blank")
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("reason must not contain control characters")
        return value


class VehicleAssign(BaseModel):
    vehicle_id: str = Field(min_length=1, max_length=30, pattern=r"^[^\x00-\x1f\x7f]+$")


class PinReset(BaseModel):
    pin: str = Field(pattern="^[0-9]{4,6}$")
