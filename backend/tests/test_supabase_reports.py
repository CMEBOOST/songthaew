import io

import pytest
from accounts_helper import ADMIN_ID, add_account, bearer
from fake_supabase import FakeBucket, FakeSupabase
from fastapi.testclient import TestClient
from image_samples import SECRET, jpeg_bytes, png_bytes
from PIL import Image

from backend import main
from backend.storage import Storage

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"1" * 32
REAL_PNG = png_bytes()
REAL_JPEG = jpeg_bytes()
ADMIN = bearer(ADMIN_ID, None, role="admin")
BUCKET = "report-images"


@pytest.fixture
def storage(tmp_path, monkeypatch):
    client = FakeSupabase({"routes": [{"id": "M", "name": "Mor", "label": "L", "color": "#f00"}]})
    add_account(client, ADMIN_ID, role="admin")
    supabase_storage = Storage(tmp_path / "unused.json", client=client)
    monkeypatch.setattr(main, "storage", supabase_storage)
    main.reports_by_ip.hits.clear()
    return supabase_storage


@pytest.fixture
def api(storage):
    return TestClient(main.app)


def image(name="a.png", data=REAL_PNG, content_type="image/png"):
    return ("images", (name, data, content_type))


def submit(api, **data):
    response = api.post("/api/reports", data={"message": "รถไม่ขยับ", **data})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def submit_with_image(api):
    response = api.post("/api/reports", data={"message": "รูป"}, files=[image()])
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_submit_report_without_images(api, storage):
    report_id = submit(api)
    rows = storage.client.tables["reports"]
    assert len(rows) == 1
    assert rows[0]["status"] == "new"
    assert storage.client.tables.get("report_images", []) == []
    listed = api.get("/api/reports", headers=ADMIN).json()
    assert [item["id"] for item in listed] == [report_id]
    assert listed[0]["images"] == []


def test_submit_report_with_two_images_stores_objects_and_rows(api, storage):
    response = api.post("/api/reports", data={"message": "รูป", "route_id": "M"}, files=[image(), image("b.jpg", REAL_JPEG, "image/jpeg")])
    assert response.status_code == 201
    report_id = response.json()["id"]
    objects = storage.client.storage.buckets[BUCKET]
    assert sorted(objects) == [f"{report_id}/0.png", f"{report_id}/1.jpg"]
    assert SECRET not in objects[f"{report_id}/1.jpg"]
    assert Image.open(io.BytesIO(objects[f"{report_id}/1.jpg"])).size == (4, 2)
    rows = sorted(storage.client.tables["report_images"], key=lambda row: row["position"])
    assert [(row["position"], row["storage_path"], row["content_type"]) for row in rows] == [
        (0, f"{report_id}/0.png", "image/png"),
        (1, f"{report_id}/1.jpg", "image/jpeg"),
    ]
    assert storage.get_report(report_id)["images"] == [{"ext": "png"}, {"ext": "jpg"}]
    assert api.get("/api/reports", headers=ADMIN).json()[0]["images"] == [{"index": 0}, {"index": 1}]


def test_unknown_route_id_is_stored_as_null(api, storage):
    submit(api, route_id="does-not-exist")
    assert storage.client.tables["reports"][0]["route_id"] is None


def test_empty_route_id_is_stored_as_null(api, storage):
    submit(api, route_id="")
    assert storage.client.tables["reports"][0]["route_id"] is None


def test_known_route_id_is_kept(api, storage):
    submit(api, route_id="M")
    assert storage.client.tables["reports"][0]["route_id"] == "M"


def test_admin_lists_reports_newest_first_and_filters_by_status(api):
    first = submit(api)
    second = submit(api)
    api.post(f"/api/reports/{first}/close", headers=ADMIN)

    def ids(status):
        return [item["id"] for item in api.get("/api/reports", params={"status": status}, headers=ADMIN).json()]

    assert ids("all") == [second, first]
    assert ids("new") == [second]
    assert ids("closed") == [first]


def test_close_report_is_idempotent(api):
    report_id = submit(api)
    first = api.post(f"/api/reports/{report_id}/close", headers=ADMIN)
    assert first.status_code == 200
    assert first.json()["status"] == "closed"
    closed_at = first.json()["closed_at"]
    assert closed_at
    second = api.post(f"/api/reports/{report_id}/close", headers=ADMIN)
    assert second.status_code == 200
    assert second.json()["closed_at"] == closed_at


def test_close_unknown_report_is_404(api):
    assert api.post("/api/reports/" + "0" * 32 + "/close", headers=ADMIN).status_code == 404


def test_image_is_served_with_nosniff_to_admin(api):
    report_id = submit_with_image(api)
    response = api.get(f"/api/reports/{report_id}/images/0", headers=ADMIN)
    assert response.status_code == 200
    assert Image.open(io.BytesIO(response.content)).size == (4, 4)
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert api.get(f"/api/reports/{report_id}/images/0").status_code == 401
    assert api.get(f"/api/reports/{report_id}/images/1", headers=ADMIN).status_code == 404


def test_image_missing_from_bucket_returns_404(api, storage):
    report_id = submit_with_image(api)
    storage.client.storage.buckets[BUCKET].clear()
    assert api.get(f"/api/reports/{report_id}/images/0", headers=ADMIN).status_code == 404


def test_failed_insert_cleans_up_uploaded_objects(storage):
    client = storage.client
    original_table = client.table

    def table(name):
        query = original_table(name)
        if name == "report_images":
            def boom():
                raise RuntimeError("insert failed")

            query.execute = boom
        return query

    client.table = table
    report = {"id": "a" * 32, "created_at": "t", "message": "m", "status": "new", "closed_at": None, "route_id": "", "page": "", "user_agent": ""}
    with pytest.raises(RuntimeError):
        storage.add_report(report, [("png", PNG), ("jpg", JPEG)])
    assert client.storage.buckets[BUCKET] == {}
    assert client.tables["reports"] == []


def test_failed_upload_removes_earlier_objects_and_leaves_no_row(storage, monkeypatch):
    real_upload = FakeBucket.upload
    calls = []

    def flaky(self, path, content, file_options=None):
        calls.append(path)
        if len(calls) == 2:
            raise RuntimeError("upload failed")
        return real_upload(self, path, content, file_options)

    monkeypatch.setattr(FakeBucket, "upload", flaky)
    report = {"id": "b" * 32, "created_at": "t", "message": "m", "status": "new", "closed_at": None, "route_id": "", "page": "", "user_agent": ""}
    with pytest.raises(RuntimeError):
        storage.add_report(report, [("png", PNG), ("jpg", JPEG)])
    assert storage.client.storage.buckets[BUCKET] == {}
    assert storage.client.tables.get("reports", []) == []


def test_report_ids_are_32_hex(api, storage):
    report_id = submit_with_image(api)
    assert len(report_id) == 32 and set(report_id) <= set("0123456789abcdef")
    # Postgres hands back hyphenated uuids; the API still exposes 32-hex.
    hyphenated = f"{report_id[:8]}-{report_id[8:12]}-{report_id[12:16]}-{report_id[16:20]}-{report_id[20:]}"
    storage.client.tables["reports"][0]["id"] = hyphenated
    assert [item["id"] for item in api.get("/api/reports", headers=ADMIN).json()] == [report_id]


@pytest.mark.parametrize("bad_id", ["not-a-uuid", "zz" * 16, "1" * 31, "1" * 33, "%27", "..", "a" * 32 + "x"])
def test_malformed_report_id_is_404_not_500(api, bad_id):
    assert api.post(f"/api/reports/{bad_id}/close", headers=ADMIN).status_code == 404
    assert api.get(f"/api/reports/{bad_id}/images/0", headers=ADMIN).status_code == 404


def test_nul_bytes_in_report_fields_are_stripped(api, storage):
    report_id = submit(api, message="รถ\x00เสีย", page="/a\x00b", route_id="M\x00")
    row = storage.client.tables["reports"][0]
    assert row["id"] == report_id
    assert row["message"] == "รถเสีย"
    assert row["page"] == "/ab"
    assert row["route_id"] == "M"
