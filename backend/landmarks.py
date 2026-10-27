"""Landmarks shown on the passenger map, read from a GeoJSON file the owner edits by hand."""
from __future__ import annotations

import json
import logging
import math
import re
import unicodedata
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

LON_RANGE = (95.0, 110.0)
LAT_RANGE = (5.0, 25.0)
DEFAULT_PRIORITY = 1

_cache: dict[Path, tuple[tuple[int, int], list[dict[str, Any]]]] = {}
_warned: set[Path] = set()


def clear_cache() -> None:
    _cache.clear()
    _warned.clear()


# Sara am typed as nikhahit + sara aa (optionally with a tone mark in between or before) is folded into U+0E33.
_NIKHAHIT_SARA_AA = re.compile("ํ([่-๋]?)า")


def _fold_sara_am(name: str) -> str:
    return _NIKHAHIT_SARA_AA.sub(lambda match: "ำ" + match.group(1), name)


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


def _priority(value: Any) -> int:
    if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 3:
        return value
    return DEFAULT_PRIORITY


def _parse_feature(feature: Any) -> dict[str, Any] | None:
    if not isinstance(feature, dict):
        return None
    geometry = feature.get("geometry")
    if not isinstance(geometry, dict) or geometry.get("type") != "Point":
        return None
    coordinates = geometry.get("coordinates")
    if not isinstance(coordinates, list) or len(coordinates) < 2:
        return None
    lon, lat = _number(coordinates[0]), _number(coordinates[1])
    if lon is None or lat is None:
        return None
    if not (LON_RANGE[0] <= lon <= LON_RANGE[1] and LAT_RANGE[0] <= lat <= LAT_RANGE[1]):
        return None
    properties = feature.get("properties")
    properties = properties if isinstance(properties, dict) else {}
    name = properties.get("name")
    if not isinstance(name, str):
        return None
    name = _fold_sara_am(unicodedata.normalize("NFC", name)).strip()
    if not name:
        return None
    return {"name": name, "priority": _priority(properties.get("priority")), "latitude": lat, "longitude": lon}


def _read(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    features = data.get("features") if isinstance(data, dict) else None
    if not isinstance(features, list):
        raise ValueError("expected a FeatureCollection with a features list")
    return [item for item in map(_parse_feature, features) if item is not None]


def load_landmarks(path: Path) -> list[dict[str, Any]]:
    """Return the valid landmarks in file order; never raises. Re-reads only when the file's mtime changes."""
    try:
        stat = path.stat()
        mtime = (stat.st_mtime_ns, stat.st_size)
    except OSError as error:
        _cache.pop(path, None)
        _warn_once(path, error)
        return []
    cached = _cache.get(path)
    if cached and cached[0] == mtime:
        return list(cached[1])
    try:
        items = _read(path)
    except Exception as error:  # never raise: bad JSON, bad encoding, RecursionError from deep nesting, ...
        _cache[path] = (mtime, [])
        _warn_once(path, error)
        return []
    _warned.discard(path)
    _cache[path] = (mtime, items)
    return list(items)


def _warn_once(path: Path, error: Exception) -> None:
    if path in _warned:
        return
    _warned.add(path)
    logger.warning("Cannot read landmarks from %s: %s", path, error)
