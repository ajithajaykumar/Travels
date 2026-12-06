import io
import uuid
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from PIL import Image, UnidentifiedImageError

from app.core.config import get_settings

settings = get_settings()

ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_IMAGE_DIMENSION = 2400


async def save_validated_image(upload: UploadFile) -> str:
    """Validate image magic bytes + decode via Pillow, re-encode cleanly to WebP, strip EXIF."""
    if upload.content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPEG, PNG, and WebP images are permitted.",
        )

    raw = await upload.read(settings.MAX_UPLOAD_BYTES + 1)
    if len(raw) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file uploaded.")
    if len(raw) > settings.MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded image exceeds the 5 MB size limit.",
        )

    # Verify authentic image content (rejects SVG, HTML, polyglot scripts, disguised executables)
    try:
        img = Image.open(io.BytesIO(raw))
        img.verify()
        img = Image.open(io.BytesIO(raw))
        if img.format not in {"JPEG", "PNG", "WEBP"}:
            raise HTTPException(status_code=400, detail="Unsupported image format.")
    except (UnidentifiedImageError, OSError, SyntaxError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or corrupted image file.")

    # Re-encode cleanly into WebP to neutralize any embedded EXIF/metadata payloads
    rgb_img = img.convert("RGB")
    rgb_img.thumbnail((MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION), Image.Resampling.LANCZOS)

    upload_root = Path(settings.UPLOAD_DIR).resolve()
    upload_root.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex}.webp"
    dest = (upload_root / safe_name).resolve()

    if dest.parent != upload_root:
        raise HTTPException(status_code=400, detail="Invalid destination path.")

    rgb_img.save(dest, format="WEBP", quality=86, method=6)
    return f"/uploads/{safe_name}"
