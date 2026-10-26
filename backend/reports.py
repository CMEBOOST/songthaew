from __future__ import annotations

from typing import Any

MAX_MESSAGE_CHARS = 2000
MAX_IMAGES = 3
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_USER_AGENT_CHARS = 200
# Whole multipart request: every allowed image at full size plus room for the text fields.
MAX_REQUEST_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES + 1024 * 1024
IMAGE_CONTENT_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}
REPORTS_UNSUPPORTED_MESSAGE = "ฟีเจอร์แจ้งปัญหายังไม่รองรับในโหมดฐานข้อมูล Supabase"


def sniff_image_extension(data: bytes) -> str | None:
    """Identify the image type from its leading bytes; the declared type and file name are never trusted."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def device_label(user_agent: str) -> str:
    if not user_agent:
        return "ไม่ทราบ"
    lowered = user_agent.lower()
    if "iphone" in lowered or "ipad" in lowered:
        return "iPhone"
    if "android" in lowered:
        return "Android"
    return "คอมพิวเตอร์"


def public_report(report: dict[str, Any]) -> dict[str, Any]:
    """Shape a stored report for the admin API: no raw user agent, no file names."""
    return {
        "id": report["id"],
        "created_at": report["created_at"],
        "message": report["message"],
        "status": report["status"],
        "closed_at": report.get("closed_at"),
        "route_id": report.get("route_id"),
        "page": report.get("page"),
        "device": device_label(report.get("user_agent", "")),
        "images": [{"index": index} for index in range(len(report.get("images", [])))],
    }
