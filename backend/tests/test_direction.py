from backend import main


def post_location(client, token, point):
    response = client.post(
        "/api/vehicles/M-01/location",
        json={"latitude": point[0], "longitude": point[1]},
        headers=token("M-01"),
    )
    assert response.status_code == 200
    return response.json()["direction"]


def test_direction_flips_at_route_ends(client, token):
    route = next(r for r in main.read_data()["routes"] if r["id"] == "M")
    start, end = main.route_endpoints(route)
    assert post_location(client, token, start) == "outbound"
    assert post_location(client, token, end) == "inbound"
    assert post_location(client, token, start) == "outbound"
