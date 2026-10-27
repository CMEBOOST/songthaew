import json
import os
import unicodedata

import pytest

from backend import landmarks
from backend.landmarks import load_landmarks
from backend.main import DATA_DIR

SHIPPED = DATA_DIR / "landmarks" / "landmarks.geojson"


def feature(name="A", lon=104.85, lat=15.23, geometry_type="Point", **props):
    properties = {} if name is None else {"name": name}
    properties.update(props)
    return {"type": "Feature", "properties": properties, "geometry": {"type": geometry_type, "coordinates": [lon, lat]}}


def write(path, *features):
    path.write_text(json.dumps({"type": "FeatureCollection", "features": list(features)}), encoding="utf-8")
    return path


@pytest.fixture(autouse=True)
def clear_cache():
    landmarks.clear_cache()
    yield
    landmarks.clear_cache()


def test_a_valid_file_returns_name_priority_and_swapped_to_lat_lon(tmp_path):
    path = write(tmp_path / "l.geojson", feature("\u0e15\u0e25\u0e32\u0e14", 104.85, 15.23, priority=2))
    assert load_landmarks(path) == [{"name": "\u0e15\u0e25\u0e32\u0e14", "priority": 2, "latitude": 15.23, "longitude": 104.85}]


def test_file_order_is_kept(tmp_path):
    path = write(tmp_path / "l.geojson", feature("C"), feature("A"), feature("B"))
    assert [item["name"] for item in load_landmarks(path)] == ["C", "A", "B"]


def test_only_point_features_are_kept(tmp_path):
    line = {"type": "Feature", "properties": {"name": "line"}, "geometry": {"type": "LineString", "coordinates": [[104.8, 15.2], [104.9, 15.3]]}}
    path = write(tmp_path / "l.geojson", feature("keep"), line, feature("poly", geometry_type="Polygon"))
    assert [item["name"] for item in load_landmarks(path)] == ["keep"]


@pytest.mark.parametrize("lon,lat", [
    ("104.85", 15.23), (104.85, "15.23"), (None, 15.23), (104.85, None), (True, 15.23),
    (float("inf"), 15.23), (104.85, float("nan")),
    (94.9, 15.23), (110.1, 15.23), (104.85, 4.9), (104.85, 25.1),
    (15.23, 104.85),  # swapped lat/lon
])
def test_bad_coordinates_are_skipped(tmp_path, lon, lat):
    path = tmp_path / "l.geojson"
    path.write_text(json.dumps({"type": "FeatureCollection", "features": [feature("bad", lon, lat), feature("ok")]}), encoding="utf-8")
    assert [item["name"] for item in load_landmarks(path)] == ["ok"]


def test_missing_or_short_coordinates_are_skipped(tmp_path):
    broken = [
        {"type": "Feature", "properties": {"name": "short"}, "geometry": {"type": "Point", "coordinates": [104.85]}},
        {"type": "Feature", "properties": {"name": "none"}, "geometry": {"type": "Point"}},
        {"type": "Feature", "properties": {"name": "null"}, "geometry": None},
        {"type": "Feature", "properties": {"name": "str"}, "geometry": {"type": "Point", "coordinates": "104.85,15.2"}},
        {"type": "Feature", "properties": {"name": "nogeo"}},
    ]
    path = write(tmp_path / "l.geojson", *broken, feature("ok"))
    assert [item["name"] for item in load_landmarks(path)] == ["ok"]


@pytest.mark.parametrize("name", [None, "", "   ", 5, ["x"]])
def test_blank_or_missing_name_is_skipped(tmp_path, name):
    bad = feature("x")
    if name is None:
        bad["properties"].pop("name")
    else:
        bad["properties"]["name"] = name
    path = write(tmp_path / "l.geojson", bad, feature("ok"))
    assert [item["name"] for item in load_landmarks(path)] == ["ok"]


def test_name_is_stripped_and_nfc_normalised(tmp_path):
    # Tone mark typed before sara u: NFC reorders the marks (combining class 103 before 107).
    typed = "\u0e17\u0e48\u0e38"
    assert unicodedata.normalize("NFC", typed) != typed
    path = write(tmp_path / "l.geojson", feature(f"  {typed}  "))
    assert load_landmarks(path)[0]["name"] == "\u0e17\u0e38\u0e48"


@pytest.mark.parametrize("typed,expected", [
    ("\u0e19\u0e49\u0e4d\u0e32", "\u0e19\u0e49\u0e33"),  # tone + nikhahit + sara aa
    ("\u0e19\u0e4d\u0e49\u0e32", "\u0e19\u0e33\u0e49"),  # nikhahit + tone + sara aa
    ("\u0e19\u0e4d\u0e32", "\u0e19\u0e33"),  # nikhahit + sara aa
    ("\u0e19\u0e33\u0e49", "\u0e19\u0e33\u0e49"),  # already sara am
])
def test_sara_am_written_as_nikhahit_plus_sara_aa_is_folded(tmp_path, typed, expected):
    path = write(tmp_path / "l.geojson", feature(typed))
    assert load_landmarks(path)[0]["name"] == expected


def test_a_bom_file_loads(tmp_path):
    path = tmp_path / "l.geojson"
    path.write_bytes(b"\xef\xbb\xbf" + json.dumps({"features": [feature("A")]}).encode("utf-8"))
    assert [item["name"] for item in load_landmarks(path)] == ["A"]


def test_a_huge_integer_coordinate_is_skipped_not_raised(tmp_path):
    path = tmp_path / "l.geojson"
    path.write_text('{"features": [{"geometry": {"type": "Point", "coordinates": [' + "9" * 400 + ', 15.2]}, "properties": {"name": "big"}}]}', encoding="utf-8")
    assert load_landmarks(path) == []


def test_deeply_nested_json_returns_empty(tmp_path):
    path = tmp_path / "l.geojson"
    path.write_text("[" * 100000 + "]" * 100000, encoding="utf-8")
    assert load_landmarks(path) == []


def test_callers_cannot_mutate_the_cache(tmp_path):
    path = write(tmp_path / "l.geojson", feature("A"))
    load_landmarks(path).clear()
    assert len(load_landmarks(path)) == 1


def test_a_size_change_with_the_same_mtime_is_reread(tmp_path):
    path = write(tmp_path / "l.geojson", feature("A"))
    stamp = path.stat().st_mtime_ns
    load_landmarks(path)
    write(path, feature("A"), feature("B"))
    os.utime(path, ns=(stamp, stamp))
    assert len(load_landmarks(path)) == 2


def test_decomposed_latin_name_is_composed(tmp_path):
    path = write(tmp_path / "l.geojson", feature("e\u0301"))
    assert load_landmarks(path)[0]["name"] == "\u00e9"


@pytest.mark.parametrize("value,expected", [
    (None, 1), (1, 1), (2, 2), (3, 3), (0, 1), (4, 1), (-1, 1),
    (2.0, 1), (2.5, 1), ("2", 1), (True, 1), (False, 1), ([2], 1),
])
def test_priority_defaults_and_falls_back_to_one(tmp_path, value, expected):
    item = feature("A")
    if value is not None:
        item["properties"]["priority"] = value
    path = write(tmp_path / "l.geojson", item)
    assert load_landmarks(path)[0]["priority"] == expected


def test_extra_properties_are_never_returned(tmp_path):
    path = write(tmp_path / "l.geojson", feature("A", visibility=True, category="x", secret="y"))
    assert set(load_landmarks(path)[0]) == {"name", "priority", "latitude", "longitude"}


def test_malformed_json_returns_empty_and_warns_once(tmp_path, caplog):
    path = tmp_path / "l.geojson"
    path.write_text("{not json", encoding="utf-8")
    with caplog.at_level("WARNING"):
        assert load_landmarks(path) == []
        assert load_landmarks(path) == []
    assert len([record for record in caplog.records if record.levelname == "WARNING"]) == 1


def test_wrong_top_level_shape_returns_empty(tmp_path):
    path = tmp_path / "l.geojson"
    path.write_text("[1, 2]", encoding="utf-8")
    assert load_landmarks(path) == []
    path.write_text('{"features": 5}', encoding="utf-8")
    landmarks.clear_cache()
    assert load_landmarks(path) == []


def test_missing_file_returns_empty_and_warns_once(tmp_path, caplog):
    with caplog.at_level("WARNING"):
        assert load_landmarks(tmp_path / "nope.geojson") == []
        assert load_landmarks(tmp_path / "nope.geojson") == []
    assert len([record for record in caplog.records if record.levelname == "WARNING"]) == 1


def test_cache_rereads_only_after_the_mtime_changes(tmp_path):
    path = write(tmp_path / "l.geojson", feature("first"))
    stamp = path.stat().st_mtime_ns
    assert [item["name"] for item in load_landmarks(path)] == ["first"]
    write(path, feature("later"))
    os.utime(path, ns=(stamp, stamp))  # same mtime: the cached answer is still served
    assert [item["name"] for item in load_landmarks(path)] == ["first"]
    os.utime(path, ns=(stamp + 5_000_000_000, stamp + 5_000_000_000))
    assert [item["name"] for item in load_landmarks(path)] == ["later"]


def test_the_shipped_file_loads_twelve_unique_landmarks_inside_ubon():
    items = load_landmarks(SHIPPED)
    assert len(items) == 12
    assert len({item["name"] for item in items}) == 12
    for item in items:
        assert 104.7 <= item["longitude"] <= 105.0, item
        assert 15.0 <= item["latitude"] <= 15.4, item
        assert item["priority"] in (1, 2, 3)


def test_endpoint_returns_the_list_without_a_token(client, tmp_path, monkeypatch):
    from backend import main

    path = write(tmp_path / "l.geojson", feature("\u0e15\u0e25\u0e32\u0e14", priority=3))
    monkeypatch.setattr(main, "LANDMARKS_FILE", path)
    response = client.get("/api/landmarks")
    assert response.status_code == 200
    assert response.json() == [{"name": "\u0e15\u0e25\u0e32\u0e14", "priority": 3, "latitude": 15.23, "longitude": 104.85}]


def test_endpoint_serves_the_shipped_file(client):
    response = client.get("/api/landmarks")
    assert response.status_code == 200
    assert len(response.json()) == 12


def test_endpoint_with_a_missing_file_is_an_empty_list(client, tmp_path, monkeypatch):
    from backend import main

    monkeypatch.setattr(main, "LANDMARKS_FILE", tmp_path / "gone.geojson")
    response = client.get("/api/landmarks")
    assert response.status_code == 200
    assert response.json() == []
