from __future__ import annotations

from pathlib import Path

import pytest

from backend.geometry import ROUTES_DIR, route_geojson_path


@pytest.mark.parametrize(
    "file_name",
    [
        "../../.env",
        "..\\..\\x",
        "C:/Windows/win.ini",
        "/etc/passwd",
        "",
        "..",
        ".",
        "route-7-outbound.geojson/..",
        "../data.json",
    ],
)
def test_route_geojson_path_rejects_unsafe_names(file_name: str) -> None:
    assert route_geojson_path(file_name) is None


@pytest.mark.parametrize(
    "file_name",
    [
        "route-7-outbound.geojson",
        "ไฟล์เส้นทาง/route-mor-daeng-outbound.geojson",
    ],
)
def test_route_geojson_path_resolves_known_files(file_name: str) -> None:
    path = route_geojson_path(file_name)
    assert isinstance(path, Path)
    assert path.is_file()
    assert path.parent == ROUTES_DIR
