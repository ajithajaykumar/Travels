import json
import logging
import re
import time
from collections import defaultdict, deque
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Deque

from app.core.config import get_settings

settings = get_settings()

_SENSITIVE_KEY_RE = re.compile(r"(password|token|secret|otp|totp|cookie|authorization|jwt|csrf|key)", re.IGNORECASE)
_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]+", re.IGNORECASE)

security_logger = logging.getLogger("aurelia.security")
if not security_logger.handlers:
    security_logger.setLevel(logging.INFO)
    stream_handler = logging.StreamHandler()
    stream_handler.setFormatter(logging.Formatter("%(message)s"))
    security_logger.addHandler(stream_handler)

    if settings.SECURITY_LOG_FILE:
        log_path = Path(settings.SECURITY_LOG_FILE)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(log_path, maxBytes=5 * 1024 * 1024, backupCount=5)
        file_handler.setFormatter(logging.Formatter("%(message)s"))
        security_logger.addHandler(file_handler)
    security_logger.propagate = False


_anomaly_buckets: dict[str, Deque[float]] = defaultdict(deque)


def _mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    return f"{local[:1] if local else '*'}***@{domain}"[:120]


def _redact_value(key: str, val: Any) -> Any:
    if _SENSITIVE_KEY_RE.search(key):
        return "[REDACTED]"
    if isinstance(val, str):
        cleaned = _BEARER_RE.sub(r"\1[REDACTED]", val)
        return cleaned[:240]
    if isinstance(val, dict):
        return {str(k): _redact_value(str(k), v) for k, v in list(val.items())[:20]}
    return val


def log_security_event(
    event_type: str,
    *,
    severity: str = "INFO",
    ip: str | None = None,
    user_id: str | None = None,
    email: str | None = None,
    path: str | None = None,
    request_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    payload: dict[str, Any] = {
        "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "event": event_type,
        "severity": severity.upper(),
    }
    if request_id:
        payload["request_id"] = request_id
    if ip:
        payload["ip"] = ip
    if user_id:
        payload["user_id"] = user_id
    if email:
        payload["email"] = _mask_email(email)
    if path:
        payload["path"] = path[:200]
    if details:
        payload["details"] = _redact_value("details", details)

    line = json.dumps(payload, separators=(",", ":"), default=str)
    level = getattr(logging, severity.upper(), logging.INFO)
    security_logger.log(level, line)


def track_security_anomaly(
    category: str,
    actor_key: str,
    *,
    threshold: int = 5,
    window_seconds: int = 300,
    ip: str | None = None,
    email: str | None = None,
) -> bool:
    """Record repeated suspicious activity and emit an ALERT event when threshold is reached."""
    now = time.time()
    bucket_key = f"{category}:{actor_key}"
    if bucket_key not in _anomaly_buckets and len(_anomaly_buckets) >= 5000:
        for k in list(_anomaly_buckets.keys())[:500]:
            del _anomaly_buckets[k]

    dq = _anomaly_buckets[bucket_key]
    cutoff = now - window_seconds
    while dq and dq[0] <= cutoff:
        dq.popleft()
    dq.append(now)

    if len(dq) == threshold:
        log_security_event(
            "SECURITY_ANOMALY_ALERT",
            severity="WARNING",
            ip=ip,
            email=email,
            details={"category": category, "count": len(dq), "window_seconds": window_seconds},
        )
        return True
    return False
