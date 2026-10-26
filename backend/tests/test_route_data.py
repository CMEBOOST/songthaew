import json

import pytest

from backend.geometry import distance_km, route_geojson_path
from backend.main import SEED_FILE


def coordinates(file_name):
    geojson = json.loads(route_geojson_path(file_name).read_text(encoding="utf-8"))
    return geojson.get("geometry", {}).get("coordinates") or geojson["features"][0]["geometry"]["coordinates"]


def as_point(lon_lat):
    return [lon_lat[1], lon_lat[0]]  # distance_km takes [lat, lon]


ROUTES_WITH_RETURN = [route for route in json.loads(SEED_FILE.read_text(encoding="utf-8"))["routes"] if route.get("inbound_file")]


@pytest.mark.parametrize("route", ROUTES_WITH_RETURN, ids=lambda route: route["id"])
def test_the_inbound_path_runs_back_from_the_end_to_the_start(route):
    """Arrival times and the simulation assume each path is ordered in its direction of travel."""
    out = coordinates(route["outbound_file"])
    back = coordinates(route["inbound_file"])
    start, end = as_point(out[0]), as_point(out[-1])
    assert distance_km(*as_point(back[0]), end) < distance_km(*as_point(back[0]), start), "inbound should start where outbound ends"
    assert distance_km(*as_point(back[-1]), start) < distance_km(*as_point(back[-1]), end), "inbound should end where outbound starts"
