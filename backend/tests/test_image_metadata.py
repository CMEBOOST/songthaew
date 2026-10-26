import io

import pytest
from image_samples import SECRET, jpeg_bytes, png_bytes, webp_bytes
from PIL import Image

from backend import main, reports
from backend.reports import strip_image_metadata

ADMIN = {"Authorization": "Bearer " + main.create_access_token("admin-default", None, role="admin")}


def open_image(data):
    image = Image.open(io.BytesIO(data))
    image.load()
    return image


def test_samples_really_carry_metadata():
    for data in (jpeg_bytes(), webp_bytes(), png_bytes(with_text=True)):
        assert SECRET in data


def test_jpeg_loses_exif_and_gps():
    cleaned = strip_image_metadata(jpeg_bytes(), "jpg")
    assert cleaned is not None
    assert SECRET not in cleaned and b"Exif" not in cleaned and b"TestPhone" not in cleaned
    image = open_image(cleaned)
    assert image.format == "JPEG"
    assert len(image.getexif()) == 0
    assert image.size == (4, 2)


def test_orientation_is_applied_before_the_tag_is_dropped():
    # Orientation 6 means "rotate 90 degrees to display"; a 4x2 sensor image must come out 2x4.
    cleaned = strip_image_metadata(jpeg_bytes(size=(4, 2), orientation=6), "jpg")
    assert open_image(cleaned).size == (2, 4)
    assert len(open_image(cleaned).getexif()) == 0


def test_png_text_chunks_are_dropped():
    cleaned = strip_image_metadata(png_bytes(with_text=True), "png")
    assert cleaned is not None and SECRET not in cleaned
    image = open_image(cleaned)
    assert image.format == "PNG"
    assert image.size == (4, 4)
    assert image.info.get("Comment") is None


def test_webp_loses_exif():
    cleaned = strip_image_metadata(webp_bytes(), "webp")
    assert cleaned is not None and SECRET not in cleaned and b"EXIF" not in cleaned
    assert open_image(cleaned).format == "WEBP"


def test_pixels_survive_for_a_flat_png():
    image = open_image(strip_image_metadata(png_bytes(), "png"))
    assert image.convert("RGB").getpixel((1, 1)) == (200, 30, 30)


def test_garbage_with_an_image_header_is_rejected():
    assert strip_image_metadata(b"\x89PNG\r\n\x1a\n" + b"0" * 32, "png") is None
    assert strip_image_metadata(b"\xff\xd8\xff\xe0" + b"1" * 32, "jpg") is None
    assert strip_image_metadata(b"", "png") is None


def test_declared_type_must_match_the_real_format():
    assert strip_image_metadata(png_bytes(), "jpg") is None
    assert strip_image_metadata(jpeg_bytes(), "png") is None


def test_images_with_too_many_pixels_are_rejected(monkeypatch):
    monkeypatch.setattr(reports, "MAX_IMAGE_PIXELS", 10)
    assert strip_image_metadata(png_bytes(size=(4, 4)), "png") is None
    assert strip_image_metadata(png_bytes(size=(3, 3)), "png") is not None


def upload(client, name, data, content_type):
    return client.post("/api/reports", data={"message": "รูป"}, files=[("images", (name, data, content_type))])


def stored_image(client, report_id, index=0):
    response = client.get(f"/api/reports/{report_id}/images/{index}", headers=ADMIN)
    assert response.status_code == 200
    return response


@pytest.mark.parametrize(
    "name, data, content_type",
    [("a.jpg", jpeg_bytes(), "image/jpeg"), ("a.webp", webp_bytes(), "image/webp"), ("a.png", png_bytes(with_text=True), "image/png")],
)
def test_uploaded_images_are_stored_without_metadata(client, name, data, content_type):
    created = upload(client, name, data, content_type)
    assert created.status_code == 201
    response = stored_image(client, created.json()["id"])
    assert response.headers["content-type"] == content_type
    assert SECRET not in response.content
    open_image(response.content)


def test_uploaded_jpeg_is_upright(client):
    created = upload(client, "a.jpg", jpeg_bytes(size=(4, 2), orientation=6), "image/jpeg")
    assert open_image(stored_image(client, created.json()["id"]).content).size == (2, 4)


def test_corrupt_image_upload_is_422_and_stores_nothing(client):
    response = upload(client, "a.png", b"\x89PNG\r\n\x1a\n" + b"0" * 32, "image/png")
    assert response.status_code == 422
    assert response.json()["detail"] == "ไฟล์ที่แนบต้องเป็นรูป JPEG, PNG หรือ WebP"
    assert client.get("/api/reports", headers=ADMIN).json() == []
    uploads = main.storage.uploads_dir
    assert not uploads.exists() or not any(uploads.iterdir())
