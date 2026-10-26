import os
import json

import pytest

from backend import main, reports
from backend.storage import Storage

TOO_BIG = "คำขอใหญ่เกินไป รูปแต่ละรูปต้องไม่เกิน 5 MB และแนบได้ไม่เกิน 3 รูป"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
ADMIN = {"Authorization": "Bearer " + main.create_access_token("admin-default", None, role="admin")}


def big_upload(client, **kwargs):
    return client.post(
        "/api/reports",
        data={"message": "x"},
        files=[("images", ("a.png", PNG + b"0" * 5000, "image/png"))],
        **kwargs,
    )


def test_oversized_body_is_413_and_stores_nothing(client, monkeypatch):
    monkeypatch.setattr(reports, "MAX_REQUEST_BYTES", 2000)
    response = big_upload(client)
    assert response.status_code == 413
    assert response.json()["detail"] == TOO_BIG
    assert client.get("/api/reports", headers=ADMIN).json() == []
    uploads = main.storage.uploads_dir
    assert not uploads.exists() or not any(uploads.iterdir())


def test_cap_does_not_affect_small_valid_submission(client, monkeypatch):
    monkeypatch.setattr(reports, "MAX_REQUEST_BYTES", 2000)
    assert client.post("/api/reports", data={"message": "small"}).status_code == 201


def test_cap_only_applies_to_reports_route(client, monkeypatch):
    monkeypatch.setattr(reports, "MAX_REQUEST_BYTES", 100)
    response = client.post("/api/auth/driver", json={"username": "demo", "pin": "0000" + " " * 500})
    assert response.status_code != 413


def test_413_carries_cors_headers(client, monkeypatch):
    monkeypatch.setattr(reports, "MAX_REQUEST_BYTES", 2000)
    response = big_upload(client, headers={"Origin": "http://localhost:5173"})
    assert response.status_code == 413
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_oversized_content_length_is_rejected_without_running_handler(client):
    response = client.post(
        "/api/reports",
        content=b"x",
        headers={"content-type": "multipart/form-data; boundary=x", "content-length": "999999999"},
    )
    assert response.status_code == 413
    assert response.json()["detail"] == TOO_BIG
    assert not main.reports_by_ip.hits
    assert client.get("/api/reports", headers=ADMIN).json() == []


def test_oversized_body_is_rejected_in_supabase_mode_too(client, monkeypatch):
    monkeypatch.setattr(main.storage, "client", object())
    monkeypatch.setattr(reports, "MAX_REQUEST_BYTES", 2000)
    assert big_upload(client).status_code == 413


def test_failed_validation_consumes_rate_limit(client):
    for _ in range(5):
        assert client.post("/api/reports", data={"message": "  "}).status_code == 422
    assert client.post("/api/reports", data={"message": "ok"}).status_code == 429


def test_json_write_is_atomic(client, tmp_path, monkeypatch):
    client.post("/api/reports", data={"message": "x"})
    assert list(tmp_path.glob("*.tmp")) == []
    storage = main.storage
    before = storage.data_file.read_text(encoding="utf-8")

    def boom(*args, **kwargs):
        raise RuntimeError("disk full")

    monkeypatch.setattr(json, "dumps", boom)
    with pytest.raises(RuntimeError):
        storage._write_json({"routes": []})
    monkeypatch.undo()
    assert storage.data_file.read_text(encoding="utf-8") == before
    assert list(tmp_path.glob("*.tmp")) == []


def test_json_write_failure_after_temp_created_cleans_up(tmp_path, monkeypatch):
    storage = Storage(tmp_path / "data.json")
    storage.data_file.write_text('{"ok": 1}', encoding="utf-8")

    def boom(*args, **kwargs):
        raise OSError("replace failed")

    monkeypatch.setattr("backend.storage.os.replace", boom)
    with pytest.raises(OSError):
        storage._write_json({"ok": 2})
    assert storage.data_file.read_text(encoding="utf-8") == '{"ok": 1}'
    assert [p.name for p in tmp_path.iterdir()] == ["data.json"]


def test_json_write_retries_permission_error_then_succeeds(tmp_path, monkeypatch):
    storage = Storage(tmp_path / "data.json")
    storage.data_file.write_text('{"ok": 1}', encoding="utf-8")
    real_replace = os.replace
    calls = []

    def flaky(src, dst):
        calls.append(src)
        if len(calls) == 1:
            raise PermissionError("file in use")
        real_replace(src, dst)

    monkeypatch.setattr("backend.storage.os.replace", flaky)
    storage._write_json({"ok": 2})
    assert len(calls) == 2
    assert json.loads(storage.data_file.read_text(encoding="utf-8")) == {"ok": 2}
    assert [p.name for p in tmp_path.iterdir()] == ["data.json"]


def test_json_write_persistent_permission_error_raises_and_cleans_up(tmp_path, monkeypatch):
    storage = Storage(tmp_path / "data.json")
    storage.data_file.write_text('{"ok": 1}', encoding="utf-8")

    def locked(src, dst):
        raise PermissionError("file in use")

    monkeypatch.setattr("backend.storage.os.replace", locked)
    with pytest.raises(PermissionError):
        storage._write_json({"ok": 2})
    assert storage.data_file.read_text(encoding="utf-8") == '{"ok": 1}'
    assert [p.name for p in tmp_path.iterdir()] == ["data.json"]


def test_consecutive_json_writes_leave_no_temp_files(tmp_path):
    storage = Storage(tmp_path / "data.json")
    storage._write_json({"n": 1})
    storage._write_json({"n": 2})
    assert json.loads(storage.data_file.read_text(encoding="utf-8")) == {"n": 2}
    assert [p.name for p in tmp_path.iterdir()] == ["data.json"]


def test_json_write_uses_unique_temp_names(tmp_path, monkeypatch):
    storage = Storage(tmp_path / "data.json")
    seen = []
    real_replace = os.replace

    def spy(src, dst):
        seen.append(str(src))
        real_replace(src, dst)

    monkeypatch.setattr("backend.storage.os.replace", spy)
    storage._write_json({"n": 1})
    storage._write_json({"n": 2})
    assert len(set(seen)) == 2
