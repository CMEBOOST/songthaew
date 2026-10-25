from backend import main


def _coordinates(body):
    return body.get("geometry", {}).get("coordinates") or body["features"][0]["geometry"]["coordinates"]


def test_outbound_geometry_is_geojson(client):
    response = client.get("/api/routes/M/geometry/outbound")
    assert response.status_code == 200
    assert len(_coordinates(response.json())) > 10


def test_route_without_inbound_is_404(client):
    response = client.get("/api/routes/7/geometry/inbound")
    assert response.status_code == 404
    assert response.json()["detail"] == "Route has no inbound geometry"


def test_unknown_route_and_bad_direction(client):
    assert client.get("/api/routes/ZZ/geometry/outbound").status_code == 404
    assert client.get("/api/routes/M/geometry/sideways").status_code == 422


def _set_outbound_file(value):
    data = main.read_data()
    for route in data["routes"]:
        if route["id"] == "M":
            route["outbound_file"] = value
    main.write_data(data)


def test_legacy_thai_path_value_still_resolves(client):
    _set_outbound_file("ไฟล์เส้นทาง/route-mor-daeng-outbound.geojson")
    response = client.get("/api/routes/M/geometry/outbound")
    assert response.status_code == 200
    assert len(_coordinates(response.json())) > 10


def test_path_traversal_value_is_404(client):
    # These names point outside ROUTES_DIR; the test relies on the guard returning
    # 404 for any name that does not resolve inside ROUTES_DIR.
    for value in ("../../data.json", "../data.json", "../../.env"):
        _set_outbound_file(value)
        response = client.get("/api/routes/M/geometry/outbound")
        assert response.status_code == 404, value
        assert response.json()["detail"] == "Route has no outbound geometry", value
