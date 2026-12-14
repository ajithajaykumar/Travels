import asyncio
import logging
import re
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.deps import require_csrf
from app.api.v1 import admin, auth, bookings, customer, public
from app.core.config import get_settings
from app.core.logging import log_security_event
from app.core.rate_limit import get_client_ip, rate_limiter

settings = get_settings()
logger = logging.getLogger("aurelia.app")

SAFE_UPLOAD_FILENAME = re.compile(r"^[a-f0-9]{32}\.(jpg|png)$")


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)

        if (
            request.method == "GET"
            and request.url.path.startswith("/api/v1/admin")
            and response.status_code in {401, 403}
            and (
                request.headers.get("sec-fetch-mode") == "navigate"
                or "text/html" in request.headers.get("accept", "").lower()
            )
        ):
            response = RedirectResponse(url="/admin/login", status_code=status.HTTP_302_FOUND)

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = (
            "camera=(), microphone=(), geolocation=(self), "
            "payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()"
        )
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
        response.headers["X-DNS-Prefetch-Control"] = "off"
        response.headers["Origin-Agent-Cluster"] = "?1"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; "
            "font-src 'self' data:; "
            "connect-src 'self'; "
            "frame-ancestors 'none'; "
            "base-uri 'self'; "
            "form-action 'self'; "
            "object-src 'none'"
        )
        is_https = (
            settings.ENVIRONMENT == "production"
            or request.headers.get("x-forwarded-proto", "").lower() == "https"
            or request.url.scheme == "https"
        )
        if is_https:
            response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"

        if request.url.path.startswith("/api/v1/auth"):
            req_origin = request.headers.get("origin")
            if req_origin is None and "access-control-allow-origin" not in {k.lower() for k in response.headers.keys()}:
                host_header = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
                proto = "https" if is_https else "http"
                candidate_origin = f"{proto}://{host_header}" if host_header else ""
                allowed = set(settings.cors_origin_list)
                trusted_origin = candidate_origin if candidate_origin in allowed else settings.FRONTEND_URL
                response.headers["Access-Control-Allow-Origin"] = trusted_origin
                response.headers["Access-Control-Allow-Credentials"] = "true"
                existing_vary = response.headers.get("Vary", "")
                if "Origin" not in existing_vary:
                    response.headers["Vary"] = f"{existing_vary}, Origin".strip(", ")

        if request.url.path.startswith("/api/v1/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
            response.headers["Pragma"] = "no-cache"
        return response


class RequestSizeAndRateMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:16]
        is_upload = request.url.path.endswith("/uploads/image")
        max_bytes = 6 * 1024 * 1024 if is_upload else 1 * 1024 * 1024

        content_length = request.headers.get("Content-Length")
        if content_length:
            try:
                if int(content_length) > max_bytes:
                    return JSONResponse(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        content={"detail": "Request payload exceeds maximum allowed size."},
                    )
            except ValueError:
                return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})

        if request.url.path.startswith("/api/"):
            ip = get_client_ip(request)
            try:
                await rate_limiter.check(f"api:ip:{ip}", limit=settings.RATE_LIMIT_API_PER_MIN, window_seconds=60)
            except HTTPException as exc:
                log_security_event("API_RATE_BLOCKED", severity="WARNING", ip=ip, path=request.url.path, request_id=request_id)
                return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})

        try:
            response = await asyncio.wait_for(
                call_next(request),
                timeout=float(settings.API_REQUEST_TIMEOUT_SECONDS),
            )
        except asyncio.TimeoutError:
            log_security_event("API_REQUEST_TIMEOUT", severity="ERROR", path=request.url.path, request_id=request_id)
            return JSONResponse(status_code=status.HTTP_504_GATEWAY_TIMEOUT, content={"detail": "Request timed out."})
        response.headers["X-Request-ID"] = request_id
        return response


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    docs_url="/api/docs" if settings.DEBUG else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if settings.DEBUG else None,
)

app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestSizeAndRateMiddleware)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_host_list)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = []
    for err in exc.errors():
        loc = ".".join(str(x) for x in err.get("loc", []) if x != "body")
        errors.append({"field": loc, "message": err.get("msg", "Invalid value")})
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={"detail": "Validation failed.", "errors": errors},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled server exception on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected internal error occurred."},
    )


@app.get("/api/v1/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "aurelia-api"}


@app.get("/uploads/{filename}")
async def serve_uploaded_media(filename: str):
    if not SAFE_UPLOAD_FILENAME.match(filename):
        raise HTTPException(status_code=404, detail="Media not found.")
    upload_root = Path(settings.UPLOAD_DIR).resolve()
    target = (upload_root / filename).resolve()
    if target.parent != upload_root or not target.is_file():
        raise HTTPException(status_code=404, detail="Media not found.")
    media_type = "image/jpeg" if filename.endswith(".jpg") else "image/png"
    return FileResponse(
        target,
        media_type=media_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cache-Control": "public, max-age=86400",
        },
    )


api_deps = [Depends(require_csrf)]
app.include_router(auth.router, prefix="/api/v1", dependencies=api_deps)
app.include_router(public.router, prefix="/api/v1", dependencies=api_deps)
app.include_router(bookings.router, prefix="/api/v1", dependencies=api_deps)
app.include_router(customer.router, prefix="/api/v1", dependencies=api_deps)
app.include_router(admin.router, prefix="/api/v1", dependencies=api_deps)
