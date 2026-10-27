from datetime import datetime, timedelta, timezone

import jwt

from backend import main

POSITION = {"latitude": 15.2, "longitude": 104.85}


def test_location_without_token_is_401(client):
    assert client.post("/api/vehicles/M-01/location", json=POSITION).status_code == 401


def test_garbage_and_expired_token_is_401(client):
    garbage = {"Authorization": "Bearer abc.def.ghi"}
    assert client.post("/api/vehicles/M-01/location", json=POSITION, headers=garbage).status_code == 401
    past = datetime.now(timezone.utc) - timedelta(hours=1)
    expired = jwt.encode(
        {"sub": "driver-demo", "vid": "M-01", "iat": past - timedelta(hours=1), "exp": past},
        main.JWT_SECRET,
        algorithm=main.JWT_ALGORITHM,
    )
    headers = {"Authorization": f"Bearer {expired}"}
    assert client.post("/api/vehicles/M-01/location", json=POSITION, headers=headers).status_code == 401


def test_token_for_other_vehicle_is_403(client, token):
    headers = token("M-01")
    assert client.post("/api/vehicles/M-02/location", json=POSITION, headers=headers).status_code == 403
    assert client.post("/api/vehicles/M-02/status", json={"status": "running"}, headers=headers).status_code == 403


def test_valid_token_updates_location(client, token):
    response = client.post("/api/vehicles/M-01/location", json=POSITION, headers=token("M-01"))
    assert response.status_code == 200
    body = response.json()
    assert body["connection_state"] == "online"
    assert body["location"]["latitude"] == POSITION["latitude"]


def test_vehicle_id_with_space(client):
    registration = {"username": "qa_space", "pin": "1234", "vehicle_id": "QA 01", "route_id": "M"}
    assert client.post("/api/auth/driver/register", json=registration).status_code == 200
    data = main.storage._read_json()
    next(item for item in data["drivers"] if item["username"] == "qa_space")["status"] = "active"  # approved by an admin
    main.storage._write_json(data)
    login = client.post("/api/auth/driver", json={"username": "qa_space", "pin": "1234"})
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    response = client.post("/api/vehicles/QA%2001/location", json=POSITION, headers=headers)
    assert response.status_code == 200


def test_get_endpoints_stay_public(client):
    assert client.get("/api/routes").status_code == 200
    assert client.get("/api/vehicles").status_code == 200
