"""Rules for the admin's driver-account actions (pure data, no I/O)."""
from __future__ import annotations

# action -> (status the account must be in, status it ends in). Reject deletes the account.
TRANSITIONS: dict[str, tuple[str, str]] = {
    "approve": ("pending", "active"),
    "reject": ("pending", "deleted"),
    "suspend": ("active", "inactive"),
    "reactivate": ("inactive", "active"),
}

STATUS_LABELS: dict[str, str] = {
    "pending": "รออนุมัติ",
    "active": "ใช้งานอยู่",
    "inactive": "ระงับ",
}

# Fixed reasons offered in the admin UI (free text up to 200 characters is also accepted for "other").
SUSPEND_REASONS: tuple[str, ...] = (
    "ปิดแอปไม่ส่งพิกัด",
    "ขับผิดกฎ",
    "ลาออก/เลิกขับ",
    "ข้อมูลไม่ถูกต้อง",
    "อื่นๆ",
)

# Statuses in which the admin may move a driver to another vehicle.
VEHICLE_CHANGE_STATUSES: tuple[str, ...] = ("pending", "active")


def conflict_message(status: str) -> str:
    return f"บัญชีนี้อยู่ในสถานะ {STATUS_LABELS.get(status, status)} ทำรายการนี้ไม่ได้"
