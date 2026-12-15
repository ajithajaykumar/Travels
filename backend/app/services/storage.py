import io
import uuid
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings

settings = get_settings()

ALLOWED_MIME_TYPES = {"image/jpeg": "JPEG", "image/png": "PNG"}
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
MAX_IMAGE_DIMENSION = 2400
Image.MAX_IMAGE_PIXELS = 25_000_000


def _validate_filename_extension(filename: str | None) -> str:
    raw_name = Path(filename or "").name.strip().lower()
    if not raw_name or "/" in (filename or "") or "\\" in (filename or ""):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid filename.")
    # Reject double extensions such as evil.php.png or shell.svg.jpg
    parts = raw_name.split(".")
    if len(parts) != 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only single-extension .jpg, .jpeg, or .png images are permitted.",
        )
    ext = f".{parts[1]}"
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPG and PNG images are permitted.",
        )
    return ext


def _matches_magic_bytes(raw: bytes, expected_format: str) -> bool:
    if expected_format == "JPEG":
        return raw.startswith(b"\xff\xd8\xff")
    if expected_format == "PNG":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    return False


async def save_validated_image(upload: UploadFile) -> str:
    """Strictly allow JPG and PNG uploads, verify magic bytes + pixels, strip all metadata, and re-encode cleanly."""
    expected_format = ALLOWED_MIME_TYPES.get((upload.content_type or "").lower())
    if not expected_format:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPG and PNG images are permitted.",
        )

    ext = _validate_filename_extension(upload.filename)
    if (expected_format == "JPEG" and ext == ".png") or (expected_format == "PNG" and ext in {".jpg", ".jpeg"}):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File extension does not match image MIME type.",
        )

    raw = await upload.read(settings.MAX_UPLOAD_BYTES + 1)
    if len(raw) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file uploaded.")
    if len(raw) > settings.MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded image exceeds the 5 MB size limit.",
        )

    if not _matches_magic_bytes(raw, expected_format):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File content does not match a valid JPG or PNG header.",
        )

    # Decoding and re-encoding a large photo takes about a second of CPU: keep it off the event loop.
    return await run_in_threadpool(_decode_clean_and_save, raw, expected_format)


def _decode_clean_and_save(raw: bytes, expected_format: str) -> str:
    """Decode, re-encode without metadata, and save. CPU-heavy: runs in a worker thread."""
    try:
        probe = Image.open(io.BytesIO(raw))
        probe.verify()
        decoded = Image.open(io.BytesIO(raw))
        decoded.load()
        if decoded.format != expected_format:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only JPG and PNG images are permitted.")
    except HTTPException:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or corrupted image file.")

    # Apply orientation before dropping EXIF/XMP/ICC/text chunks cleanly via fresh pixel image
    oriented = ImageOps.exif_transpose(decoded)
    oriented.thumbnail((MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION), Image.Resampling.LANCZOS)

    upload_root = Path(settings.UPLOAD_DIR).resolve()
    upload_root.mkdir(parents=True, exist_ok=True)

    if expected_format == "JPEG":
        rgb = oriented.convert("RGB")
        sanitized = Image.frombytes("RGB", rgb.size, rgb.tobytes())
        safe_name = f"{uuid.uuid4().hex}.jpg"
        dest = (upload_root / safe_name).resolve()
        if dest.parent != upload_root:
            raise HTTPException(status_code=400, detail="Invalid destination path.")
        sanitized.save(dest, format="JPEG", quality=88, optimize=True)
    else:
        target_mode = "RGBA" if "A" in oriented.getbands() else "RGB"
        converted = oriented.convert(target_mode)
        sanitized = Image.frombytes(target_mode, converted.size, converted.tobytes())
        safe_name = f"{uuid.uuid4().hex}.png"
        dest = (upload_root / safe_name).resolve()
        if dest.parent != upload_root:
            raise HTTPException(status_code=400, detail="Invalid destination path.")
        sanitized.save(dest, format="PNG", optimize=True)

    return f"/uploads/{safe_name}"
