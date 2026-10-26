from __future__ import annotations

import io
from typing import Any

from PIL import Image, ImageOps

MAX_MESSAGE_CHARS = 2000
MAX_IMAGES = 3
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_USER_AGENT_CHARS = 200
# Whole multipart request: every allowed image at full size plus room for the text fields.
MAX_REQUEST_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES + 1024 * 1024
# Largest image (width x height) that is decoded; a 5 MB file can still expand to a huge bitmap.
MAX_IMAGE_PIXELS = 40_000_000
IMAGE_FORMATS = {"jpg": "JPEG", "png": "PNG", "webp": "WEBP"}
IMAGE_CONTENT_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


def sniff_image_extension(data: bytes) -> str | None:
    """Identify the image type from its leading bytes; the declared type and file name are never trusted."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def strip_image_metadata(data: bytes, extension: str) -> bytes | None:
    """Re-encode an image without EXIF/GPS/text metadata, keeping it upright; None if it is not a valid image.

    The EXIF orientation is applied to the pixels first, otherwise phone photos would turn sideways once the tag is gone.
    """
    expected = IMAGE_FORMATS.get(extension)
    try:
        with Image.open(io.BytesIO(data)) as image:
            if expected is None or image.format != expected:
                return None
            if image.width * image.height > MAX_IMAGE_PIXELS:
                return None
            image.load()
            upright = ImageOps.exif_transpose(image)
            if expected == "JPEG" and upright.mode not in ("RGB", "L"):
                upright = upright.convert("RGB")
            out = io.BytesIO()
            options = {"JPEG": {"quality": 90}, "PNG": {"optimize": True}, "WEBP": {"quality": 90}}[expected]
            upright.save(out, expected, **options)  # no exif/icc/info passed on, so none is written
            return out.getvalue()
    except Exception:  # Pillow raises many different errors for damaged files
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
