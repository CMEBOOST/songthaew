def wrong_pin(client, username="victim"):
    return client.post("/api/auth/driver", json={"username": username, "pin": "0000"})


def test_sixth_wrong_pin_is_429_with_retry_after(client):
    assert [wrong_pin(client).status_code for _ in range(5)] == [401] * 5
    response = wrong_pin(client)
    assert response.status_code == 429
    assert int(response.headers["Retry-After"]) > 0


def test_lock_ignores_username_case(client):
    for _ in range(5):
        wrong_pin(client, "victim")
    assert wrong_pin(client, "VICTIM").status_code == 429


def test_success_resets_user_counter(client):
    for _ in range(4):
        assert wrong_pin(client, "driver").status_code == 401
    assert client.post("/api/auth/driver", json={"username": "driver", "pin": "1234"}).status_code == 200
    for _ in range(4):
        assert wrong_pin(client, "driver").status_code != 429


def test_ip_cap_with_rotating_usernames(client):
    assert [wrong_pin(client, f"user{i}").status_code for i in range(20)] == [401] * 20
    assert wrong_pin(client, "user20").status_code == 429


def test_register_limited_per_ip(client):
    def register(i):
        return client.post(
            "/api/auth/driver/register",
            json={"username": f"reg{i}", "pin": "1234", "vehicle_id": f"ZZ-{i}", "route_id": "ZZ"},
        )

    assert [register(i).status_code for i in range(10)] == [404] * 10
    assert register(10).status_code == 429
