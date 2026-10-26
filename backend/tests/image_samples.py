"""Small real images for upload tests; JPEG and WebP carry private metadata on purpose."""
import io

from PIL import Image, PngImagePlugin

SECRET = b"secret-home-address"


def png_bytes(size=(4, 4), with_text=False):
    info = PngImagePlugin.PngInfo()
    if with_text:
        info.add_text("Comment", SECRET.decode())
    out = io.BytesIO()
    Image.new("RGB", size, (200, 30, 30)).save(out, "PNG", pnginfo=info if with_text else None)
    return out.getvalue()


def _exif(orientation):
    exif = Image.Exif()
    exif[0x0112] = orientation  # Orientation
    exif[0x010E] = SECRET.decode()  # ImageDescription
    exif[0x010F] = "TestPhone"  # Make
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (15.0, 14.0, 30.0)
    gps[3] = "E"
    gps[4] = (104.0, 51.0, 0.0)
    return exif


def jpeg_bytes(size=(4, 2), orientation=1):
    out = io.BytesIO()
    Image.new("RGB", size, (30, 200, 30)).save(out, "JPEG", exif=_exif(orientation))
    return out.getvalue()


def webp_bytes(size=(4, 2)):
    out = io.BytesIO()
    Image.new("RGB", size, (30, 30, 200)).save(out, "WEBP", exif=_exif(1))
    return out.getvalue()
