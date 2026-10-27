import bcrypt
import pytest
from accounts_helper import bearer
from fake_supabase import FakeSupabase

from backend import auth, main
from backend.storage import Storage

ADMIN_JSON_ID = "admin-default"
SUPABASE_ADMIN_ID = "00000000-0000-4000-8000-0000000000a1"
MISSING_UUID = "00000000-0000-4000-8000-00000000ffff"


def make_supabase_storage(tmp_path):
    client = FakeSupabase(
        {
            "routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}],
            "accounts": [
                {"id": SUPABASE_ADMIN_ID, "username": "boss", "pin_hash": "h", "role": "admin", "status": "active",
                 "created_at": "2025-01-01T00:00:00+00:00"}
            ],
            "vehicles": [
                {"id": "Y-01", "route_id": "M", "account_id": None, "direction": "outbound", "status": "offline"},
            ],
            "trips": [],
            "admin_log": [],
        },
        unique={
            "accounts": [lambda row: str(row["username"]).lower()],
            "vehicles": [lambda row: row.get("account_id")],
        },
    )
    return Storage(tmp_path / "unused.json", client=client)


@pytest.fixture(params=["json", "supabase"])
def api(request, client, tmp_path, monkeypatch):
    if request.param == "supabase":
        monkeypatch.setattr(main, "storage", make_supabase_storage(tmp_path))
    return client


@pytest.fixture
def free_vehicle(api):
    """Id of a vehicle nobody owns."""
    return "M-02" if main.storage.client is None else "Y-01"


@pytest.fixture
def admin(api):
    admin_id = ADMIN_JSON_ID if main.storage.client is None else SUPABASE_ADMIN_ID
    return bearer(admin_id, None, role="admin")


@pytest.fixture
def broadcasts(monkeypatch):
    sent = []

    async def record(message):
        sent.append(message)

    monkeypatch.setattr(main.manager, "broadcast", record)
    return sent


def register(api, username="newbie", vehicle_id="Z-01", pin="1234"):
    response = api.post(
        "/api/auth/driver/register",
        json={"username": username, "pin": pin, "route_id": "M", "vehicle_id": vehicle_id},
    )
    assert response.status_code == 200, response.text
    return response.json()["driver_id"]


def login(api, username="newbie", pin="1234"):
    return api.post("/api/auth/driver", json={"username": username, "pin": pin})


def act(api, admin, account_id, action, body=None):
    return api.post(f"/api/admin/drivers/{account_id}/{action}", json=body, headers=admin)


def force_status(account_id, status):
    storage = main.storage
    if storage.client is None:
        data = storage._read_json()
        next(d for d in data["drivers"] if d["id"] == account_id)["status"] = status
        storage._write_json(data)
    else:
        next(r for r in storage.client.tables["accounts"] if r["id"] == account_id)["status"] = status
    auth.clear_account_cache()


def log_rows():
    return main.storage.list_admin_log(50)


def driver_headers(api):
    """Token of a real, active driver."""
    if main.storage.client is None:
        return bearer("driver-demo", "M-01")
    account_id = register(api, "tokenuser", "T-01")
    force_status(account_id, "active")
    return bearer(account_id, "T-01")


def worker_headers(api, username="newbie", vehicle_id="Z-01"):
    return {"Authorization": "Bearer " + login(api, username).json()["access_token"]}


ENDPOINTS = [
    ("get", "/api/admin/drivers", None),
    ("post", "/api/admin/drivers/{id}/approve", None),
    ("post", "/api/admin/drivers/{id}/reject", None),
    ("post", "/api/admin/drivers/{id}/suspend", {"reason": "x"}),
    ("post", "/api/admin/drivers/{id}/reactivate", None),
    ("post", "/api/admin/drivers/{id}/vehicle", {"vehicle_id": "M-02"}),
    ("post", "/api/admin/drivers/{id}/pin", {"pin": "4321"}),
]


@pytest.mark.parametrize("method,path,body", ENDPOINTS)
def test_every_endpoint_requires_an_admin(api, method, path, body):
    path = path.replace("{id}", MISSING_UUID)
    kwargs = {} if method == "get" else {"json": body}
    assert getattr(api, method)(path, **kwargs).status_code == 401
    assert getattr(api, method)(path, headers=driver_headers(api), **kwargs).status_code == 403


def test_list_filters_by_status_and_hides_admins(api, admin):
    pending_id = register(api, "pat", "Z-01")
    active_id = register(api, "alice", "Z-02")
    force_status(active_id, "active")
    everyone = api.get("/api/admin/drivers", headers=admin).json()
    usernames = {item["username"] for item in everyone}
    assert {"pat", "alice"} <= usernames and "admin" not in usernames and "boss" not in usernames
    pending = api.get("/api/admin/drivers?status=pending", headers=admin).json()
    assert [item["id"] for item in pending] == [pending_id]
    assert api.get("/api/admin/drivers?status=bogus", headers=admin).status_code == 422


def test_approve_pending_activates_and_logs(api, admin):
    account_id = register(api)
    assert login(api).status_code == 403
    response = act(api, admin, account_id, "approve")
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == account_id and body["username"] == "newbie" and body["status"] == "active"
    assert body["vehicle_id"] == "Z-01"
    assert login(api).status_code == 200
    assert [(r["action"], r["target"]) for r in log_rows()] == [("driver.approve", "newbie")]


def test_actions_out_of_order_return_409_without_log(api, admin):
    account_id = register(api)
    assert act(api, admin, account_id, "suspend", {"reason": "x"}).status_code == 409
    assert act(api, admin, account_id, "reactivate").status_code == 409
    assert act(api, admin, account_id, "approve").status_code == 200
    again = act(api, admin, account_id, "approve")
    assert again.status_code == 409
    assert again.json()["detail"] == "บัญชีนี้อยู่ในสถานะ ใช้งานอยู่ ทำรายการนี้ไม่ได้"
    assert act(api, admin, account_id, "reject").status_code == 409
    other = register(api, "other", "Z-02")
    detail = act(api, admin, other, "suspend", {"reason": "x"}).json()["detail"]
    assert detail == "บัญชีนี้อยู่ในสถานะ รออนุมัติ ทำรายการนี้ไม่ได้"
    assert [r["action"] for r in log_rows()] == ["driver.approve"]


def test_suspend_then_reactivate_records_reason(api, admin):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    suspended = act(api, admin, account_id, "suspend", {"reason": "ขับผิดกฎ"})
    assert suspended.status_code == 200
    assert suspended.json()["status"] == "inactive" and suspended.json()["status_note"] == "ขับผิดกฎ"
    assert login(api).json()["detail"] == "บัญชีถูกระงับ: ขับผิดกฎ"
    assert act(api, admin, account_id, "suspend", {"reason": ""}).status_code == 422
    assert act(api, admin, account_id, "suspend", {"reason": "x" * 201}).status_code == 422
    reactivated = act(api, admin, account_id, "reactivate")
    assert reactivated.json()["status"] == "active" and reactivated.json()["status_note"] is None
    actions = [(r["action"], r["detail"]) for r in reversed(log_rows())]
    assert actions[1] == ("driver.suspend", {"reason": "ขับผิดกฎ"})
    assert actions[2][0] == "driver.reactivate"


def test_suspend_takes_effect_immediately(api, admin):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    url = "/api/vehicles/Z-01/status"
    # Prime the account cache with an authorised request.
    assert api.post(url, json={"status": "offline"}, headers=headers).status_code == 200
    assert act(api, admin, account_id, "suspend", {"reason": "ขับผิดกฎ"}).status_code == 200
    # No clear_account_cache here: only invalidate_account inside the endpoint may drop the cached answer.
    assert api.post(url, json={"status": "offline"}, headers=headers).status_code == 401


def test_suspend_stops_running_trip_sets_vehicle_offline_and_broadcasts(api, admin, broadcasts):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    assert main.storage.get_vehicle("Z-01")["status"] == "running"
    broadcasts.clear()
    assert act(api, admin, account_id, "suspend", {"reason": "ขับผิดกฎ"}).status_code == 200
    assert main.storage.get_vehicle("Z-01")["status"] == "offline"
    if main.storage.client is not None:
        trips = main.storage.client.tables["trips"]
        assert trips and all(t["status"] == "stopped" for t in trips)
    assert len(broadcasts) == 1
    assert broadcasts[0]["type"] == "vehicle.status_updated"
    assert broadcasts[0]["vehicle"]["id"] == "Z-01" and broadcasts[0]["vehicle"]["status"] == "offline"


def test_suspend_of_idle_vehicle_does_not_broadcast(api, admin, broadcasts):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    act(api, admin, account_id, "suspend", {"reason": "x"})
    assert broadcasts == []


def test_reject_frees_vehicle_for_new_registration(api, admin):
    account_id = register(api, "pat", "Z-01")
    response = act(api, admin, account_id, "reject")
    assert response.status_code == 200
    assert response.json() == {"username": "pat", "vehicle_id": "Z-01", "vehicle_deleted": True}
    assert all(item["id"] != account_id for item in api.get("/api/admin/drivers", headers=admin).json())
    assert act(api, admin, account_id, "reject").status_code == 404
    register(api, "pat2", "Z-01")  # the id is free again
    assert [(r["action"], r["target"]) for r in log_rows()] == [("driver.reject", "pat")]


def test_admin_cannot_target_admin_account(api, admin):
    admin_id = ADMIN_JSON_ID if main.storage.client is None else SUPABASE_ADMIN_ID
    for action, body in [("approve", None), ("reject", None), ("suspend", {"reason": "x"}),
                         ("reactivate", None), ("vehicle", {"vehicle_id": "M-02"}), ("pin", {"pin": "4321"})]:
        response = act(api, admin, admin_id, action, body)
        assert response.status_code == 404, action
        assert response.json()["detail"] == "ไม่พบบัญชีคนขับ"
    assert act(api, admin, "no-such-id", "approve").status_code == 404
    assert act(api, admin, MISSING_UUID, "approve").status_code == 404
    assert log_rows() == []


def test_change_vehicle_conflict_missing_and_old_token_rejected(api, admin, free_vehicle):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    old_token = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "offline"}, headers=old_token).status_code == 200
    register(api, "other", "Z-02")
    assert act(api, admin, account_id, "vehicle", {"vehicle_id": "Z-02"}).status_code == 409
    missing = act(api, admin, account_id, "vehicle", {"vehicle_id": "NOPE-9"})
    assert missing.status_code == 404 and missing.json()["detail"] == "ไม่พบรถ"
    changed = act(api, admin, account_id, "vehicle", {"vehicle_id": free_vehicle})
    assert changed.status_code == 200 and changed.json()["vehicle_id"] == free_vehicle
    # The old token still names Z-01, which this account no longer owns.
    assert api.post("/api/vehicles/Z-01/status", json={"status": "offline"}, headers=old_token).status_code == 401
    entries = [r for r in log_rows() if r["action"] == "driver.vehicle"]
    assert [e["detail"] for e in entries] == [{"from": "Z-01", "to": free_vehicle}]
    assert [e["action"] for e in log_rows()].count("driver.vehicle") == 1


def test_change_vehicle_of_running_vehicle_sets_it_offline_and_broadcasts(api, admin, broadcasts, free_vehicle):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    broadcasts.clear()
    assert act(api, admin, account_id, "vehicle", {"vehicle_id": free_vehicle}).status_code == 200
    assert main.storage.get_vehicle("Z-01")["status"] == "offline"
    assert [m["vehicle"]["id"] for m in broadcasts] == ["Z-01"]


def test_change_vehicle_not_allowed_for_suspended_account(api, admin, free_vehicle):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    act(api, admin, account_id, "suspend", {"reason": "x"})
    assert act(api, admin, account_id, "vehicle", {"vehicle_id": free_vehicle}).status_code == 409


def test_reset_pin_validates_and_allows_new_pin_login(api, admin):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    for bad in ("123", "1234567", "12ab", ""):
        assert act(api, admin, account_id, "pin", {"pin": bad}).status_code == 422, bad
    response = act(api, admin, account_id, "pin", {"pin": "654321"})
    assert response.status_code == 200 and response.json()["username"] == "newbie"
    assert login(api, pin="1234").status_code == 401
    assert login(api, pin="654321").status_code == 200
    stored = main.storage.find_driver("newbie")
    assert bcrypt.checkpw(b"654321", stored["pin_hash"].encode())
    assert [r["action"] for r in log_rows()][0] == "driver.pin"
    assert "654321" not in str(log_rows())


def test_response_never_contains_pin_hash(api, admin, free_vehicle):
    account_id = register(api)
    responses = [
        api.get("/api/admin/drivers", headers=admin),
        act(api, admin, account_id, "approve"),
        act(api, admin, account_id, "pin", {"pin": "4321"}),
        act(api, admin, account_id, "vehicle", {"vehicle_id": free_vehicle}),
        act(api, admin, account_id, "suspend", {"reason": "x"}),
        act(api, admin, account_id, "reactivate"),
        act(api, admin, register(api, "gone", "Z-09"), "reject"),
    ]
    for response in responses:
        assert response.status_code == 200
        assert "pin_hash" not in response.text and "$2b$" not in response.text


def test_every_action_writes_one_log_row_with_target_username(api, admin, free_vehicle):
    account_id = register(api, "carol", "Z-01")
    steps = [
        ("approve", None, "driver.approve"),
        ("pin", {"pin": "4321"}, "driver.pin"),
        ("vehicle", {"vehicle_id": free_vehicle}, "driver.vehicle"),
        ("suspend", {"reason": "ขับผิดกฎ"}, "driver.suspend"),
        ("reactivate", None, "driver.reactivate"),
    ]
    for count, (action, body, expected) in enumerate(steps, start=1):
        assert act(api, admin, account_id, action, body).status_code == 200
        rows = log_rows()
        assert len(rows) == count
        assert rows[0]["action"] == expected and rows[0]["target"] == "carol"
    rejected = register(api, "dave", "Z-05")
    act(api, admin, rejected, "reject")
    assert log_rows()[0]["action"] == "driver.reject" and log_rows()[0]["target"] == "dave"
    assert log_rows()[0]["admin"] in ("admin", "boss")


def test_log_failure_does_not_fail_the_action(api, admin, monkeypatch, caplog):
    def broken(*args, **kwargs):
        raise RuntimeError("log table down")

    monkeypatch.setattr(main.storage, "append_admin_log", broken)
    account_id = register(api)
    with caplog.at_level("WARNING"):
        response = act(api, admin, account_id, "approve")
    assert response.status_code == 200 and response.json()["status"] == "active"
    assert any("admin log" in record.getMessage().lower() for record in caplog.records)


# ---------- fix round 1 ----------

def skip_precheck(monkeypatch):
    """Make the status pre-check pass although the account has changed (the double-click race)."""
    monkeypatch.setattr(main, "require_status", lambda action, account: None)


def test_double_approve_race_gives_one_success_one_409_and_one_log_row(api, admin, monkeypatch):
    account_id = register(api)
    assert act(api, admin, account_id, "approve").status_code == 200
    skip_precheck(monkeypatch)
    second = act(api, admin, account_id, "approve")
    assert second.status_code == 409
    assert second.json()["detail"] == "บัญชีนี้อยู่ในสถานะ ใช้งานอยู่ ทำรายการนี้ไม่ได้"
    assert [r["action"] for r in log_rows()] == ["driver.approve"]


def test_suspend_and_reactivate_races_are_guarded_too(api, admin, monkeypatch):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    assert act(api, admin, account_id, "suspend", {"reason": "x"}).status_code == 200
    skip_precheck(monkeypatch)
    assert act(api, admin, account_id, "suspend", {"reason": "y"}).status_code == 409
    assert act(api, admin, account_id, "reactivate").status_code == 200
    assert act(api, admin, account_id, "reactivate").status_code == 409
    assert [r["action"] for r in log_rows()] == ["driver.reactivate", "driver.suspend", "driver.approve"]
    assert main.storage.get_account(account_id)["status"] == "active"


def test_reject_race_after_approval_is_409_and_keeps_the_account(api, admin, monkeypatch):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    skip_precheck(monkeypatch)
    assert act(api, admin, account_id, "reject").status_code == 409
    assert main.storage.get_account(account_id)["status"] == "active"
    assert main.storage.get_account(account_id)["vehicle_id"] == "Z-01"
    assert [r["action"] for r in log_rows()] == ["driver.approve"]


def test_set_account_status_expected_guard(api):
    account_id = register(api)
    assert main.storage.set_account_status(account_id, "active", expected="inactive") is False
    assert main.storage.get_account(account_id)["status"] == "pending"
    assert main.storage.set_account_status(account_id, "active", expected="pending") is True
    assert main.storage.get_account(account_id)["status"] == "active"


def watch_cache_when_vehicle_is_stopped(monkeypatch, account_id):
    seen = []
    real = main.stop_running_vehicle

    def spy(vehicle_id):
        seen.append(account_id in auth._account_cache)
        return real(vehicle_id)

    monkeypatch.setattr(main, "stop_running_vehicle", spy)
    return seen


def test_suspend_drops_the_cached_account_before_stopping_the_vehicle(api, admin, monkeypatch):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    assert account_id in auth._account_cache  # primed by the authorised request
    seen = watch_cache_when_vehicle_is_stopped(monkeypatch, account_id)
    assert act(api, admin, account_id, "suspend", {"reason": "x"}).status_code == 200
    assert seen == [False]


def test_change_vehicle_drops_the_cached_account_before_stopping_the_old_vehicle(api, admin, monkeypatch, free_vehicle):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    assert account_id in auth._account_cache
    seen = watch_cache_when_vehicle_is_stopped(monkeypatch, account_id)
    assert act(api, admin, account_id, "vehicle", {"vehicle_id": free_vehicle}).status_code == 200
    assert seen == [False]


@pytest.mark.parametrize("reason", ["", "   ", "\t\n", "bad\x00reason", "bad\x07reason", "line\nbreak"])
def test_suspend_reason_blank_or_control_characters_is_422(api, admin, reason):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    assert act(api, admin, account_id, "suspend", {"reason": reason}).status_code == 422
    assert main.storage.get_account(account_id)["status"] == "active"


def test_suspend_reason_is_stripped(api, admin):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    response = act(api, admin, account_id, "suspend", {"reason": "  ขับผิดกฎ  "})
    assert response.status_code == 200 and response.json()["status_note"] == "ขับผิดกฎ"
    assert log_rows()[0]["detail"] == {"reason": "ขับผิดกฎ"}


def test_choosing_the_same_vehicle_changes_nothing(api, admin, broadcasts):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    broadcasts.clear()
    before = len(log_rows())
    response = act(api, admin, account_id, "vehicle", {"vehicle_id": "z-01"})
    assert response.status_code == 200 and response.json()["vehicle_id"] == "Z-01"
    assert len(log_rows()) == before
    assert main.storage.get_vehicle("Z-01")["status"] == "running"
    assert broadcasts == []


def test_broadcast_goes_out_even_if_building_the_response_fails(api, admin, broadcasts, monkeypatch):
    account_id = register(api)
    act(api, admin, account_id, "approve")
    headers = worker_headers(api)
    assert api.post("/api/vehicles/Z-01/status", json={"status": "running"}, headers=headers).status_code == 200
    broadcasts.clear()

    def vanished(_account_id):
        raise main.HTTPException(status_code=404, detail=main.NOT_A_DRIVER)

    monkeypatch.setattr(main, "driver_view", vanished)
    assert act(api, admin, account_id, "suspend", {"reason": "x"}).status_code == 404
    assert [m["vehicle"]["id"] for m in broadcasts] == ["Z-01"]
