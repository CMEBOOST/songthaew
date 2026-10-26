from backend import main
from backend.reports import MAX_IMAGE_BYTES, device_label, sniff_image_extension

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"0" * 32
WEBP = b"RIFF\x00\x00\x00\x00WEBP" + b"0" * 32
ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36"
ADMIN = {"Authorization": "Bearer " + main.create_access_token("admin-default", None, role="admin")}
DRIVER = {"Authorization": "Bearer " + main.create_access_token("driver-demo", "M-01")}


def png_file(name="a.png", data=PNG, content_type="image/png"):
    return ("images", (name, data, content_type))


def list_all(client, status="all"):
    response = client.get("/api/reports", params={"status": status}, headers=ADMIN)
    assert response.status_code == 200
    return response.json()


def test_sniff_image_extension():
    assert sniff_image_extension(PNG) == "png"
    assert sniff_image_extension(JPEG) == "jpg"
    assert sniff_image_extension(WEBP) == "webp"
    assert sniff_image_extension(b"hello") is None
    assert sniff_image_extension(b"GIF89a" + b"0" * 20) is None
    assert sniff_image_extension(b"") is None


def test_device_label():
    assert device_label(ANDROID_UA) == "Android"
    assert device_label("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)") == "iPhone"
    assert device_label("Mozilla/5.0 (Windows NT 10.0; Win64; x64)") == "คอมพิวเตอร์"
    assert device_label("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)") == "คอมพิวเตอร์"
    assert device_label("") == "ไม่ทราบ"


def test_public_can_submit_text_only(client):
    response = client.post("/api/reports", data={"message": "รถ M-01 ไม่ขยับ"})
    assert response.status_code == 201
    assert response.json()["id"]
    reports = list_all(client)
    assert len(reports) == 1
    assert reports[0]["status"] == "new"
    assert reports[0]["message"] == "รถ M-01 ไม่ขยับ"
    assert reports[0]["images"] == []


def test_submit_with_image_and_admin_downloads_it(client):
    response = client.post("/api/reports", data={"message": "รูปประกอบ"}, files=[png_file()])
    assert response.status_code == 201
    report = list_all(client)[0]
    assert report["images"] == [{"index": 0}]
    image = client.get(f"/api/reports/{report['id']}/images/0", headers=ADMIN)
    assert image.status_code == 200
    assert image.headers["content-type"] == "image/png"
    assert image.content == PNG


def test_context_fields_are_stored(client):
    response = client.post(
        "/api/reports",
        data={"message": "x", "route_id": "M", "page": "/"},
        headers={"User-Agent": ANDROID_UA},
    )
    assert response.status_code == 201
    report = list_all(client)[0]
    assert report["route_id"] == "M"
    assert report["page"] == "/"
    assert report["device"] == "Android"
    assert "user_agent" not in report


def test_blank_or_too_long_message_is_422(client):
    blank = client.post("/api/reports", data={"message": "   "})
    assert blank.status_code == 422
    assert blank.json()["detail"] == "กรุณากรอกรายละเอียดปัญหา"
    long = client.post("/api/reports", data={"message": "ก" * 2001})
    assert long.status_code == 422
    assert long.json()["detail"] == "ข้อความยาวเกิน 2000 ตัวอักษร"
    assert client.post("/api/reports", data={"message": "ก" * 2000}).status_code == 201


def test_image_limits(client):
    four = client.post("/api/reports", data={"message": "x"}, files=[png_file(f"{i}.png") for i in range(4)])
    assert four.status_code == 422
    assert four.json()["detail"] == "แนบรูปได้ไม่เกิน 3 รูป"
    fake = client.post("/api/reports", data={"message": "x"}, files=[png_file("a.png", b"not an image at all")])
    assert fake.status_code == 422
    assert fake.json()["detail"] == "ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP"
    big = client.post(
        "/api/reports", data={"message": "x"}, files=[png_file("big.png", PNG + b"0" * MAX_IMAGE_BYTES)]
    )
    assert big.status_code == 413
    assert big.json()["detail"] == "รูปแต่ละรูปต้องไม่เกิน 5 MB"
    assert list_all(client) == []
    uploads = main.storage.uploads_dir
    assert not uploads.exists() or not any(uploads.iterdir())


def test_html_message_is_stored_verbatim(client):
    text = "<script>alert(1)</script>"
    assert client.post("/api/reports", data={"message": text}).status_code == 201
    assert list_all(client)[0]["message"] == text


def test_admin_endpoints_require_admin_role(client):
    report_id = client.post("/api/reports", data={"message": "x"}, files=[png_file()]).json()["id"]
    calls = [
        ("get", "/api/reports"),
        ("post", f"/api/reports/{report_id}/close"),
        ("get", f"/api/reports/{report_id}/images/0"),
    ]
    for method, url in calls:
        assert getattr(client, method)(url).status_code == 401
        assert getattr(client, method)(url, headers=DRIVER).status_code == 403
        assert getattr(client, method)(url, headers=ADMIN).status_code == 200


def test_close_report(client):
    report_id = client.post("/api/reports", data={"message": "x"}).json()["id"]
    closed = client.post(f"/api/reports/{report_id}/close", headers=ADMIN)
    assert closed.status_code == 200
    assert closed.json()["status"] == "closed"
    closed_at = closed.json()["closed_at"]
    assert closed_at
    again = client.post(f"/api/reports/{report_id}/close", headers=ADMIN)
    assert again.json()["closed_at"] == closed_at
    assert list_all(client, "new") == []
    assert [item["id"] for item in list_all(client, "closed")] == [report_id]
    assert client.post("/api/reports/nope/close", headers=ADMIN).status_code == 404
    assert client.get(f"/api/reports/{report_id}/images/0", headers=ADMIN).status_code == 404
    assert client.get("/api/reports/nope/images/0", headers=ADMIN).status_code == 404
    assert client.get("/api/reports/..%2F..%2Fdata/images/0", headers=ADMIN).status_code == 404


def test_list_is_newest_first(client):
    first = client.post("/api/reports", data={"message": "first"}).json()["id"]
    second = client.post("/api/reports", data={"message": "second"}).json()["id"]
    assert [item["id"] for item in list_all(client)] == [second, first]


def test_submit_is_rate_limited_per_ip(client):
    for _ in range(5):
        assert client.post("/api/reports", data={"message": "x"}).status_code == 201
    limited = client.post("/api/reports", data={"message": "x"})
    assert limited.status_code == 429
    assert "retry-after" in limited.headers


def test_reports_unavailable_in_supabase_mode(client, monkeypatch):
    monkeypatch.setattr(main.storage, "client", object())
    message = "ฟีเจอร์แจ้งปัญหายังไม่รองรับในโหมดฐานข้อมูล Supabase"
    post = client.post("/api/reports", data={"message": "x"})
    assert (post.status_code, post.json()["detail"]) == (503, message)
    assert not main.reports_by_ip.hits
    get = client.get("/api/reports", headers=ADMIN)
    assert (get.status_code, get.json()["detail"]) == (503, message)
    assert client.get("/api/reports").status_code == 401


def test_cors_preflight_allows_multipart_with_authorization(client):
    response = client.options(
        "/api/reports",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,authorization",
        },
    )
    assert response.status_code == 200
