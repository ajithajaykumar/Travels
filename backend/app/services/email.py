from email.message import EmailMessage
import logging

import aiosmtplib
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import EmailLog

settings = get_settings()
logger = logging.getLogger("aurelia.email")


def _mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    prefix = local[:1] if local else "*"
    return f"{prefix}***@{domain}"


async def send_email(
    db: AsyncSession,
    *,
    recipient_email: str,
    subject: str,
    body_text: str,
) -> None:
    status_str = "logged"
    if settings.SMTP_HOST:
        try:
            # Defense-in-depth: strip CR/LF so no caller can inject extra SMTP headers
            safe_recipient = recipient_email.replace("\r", "").replace("\n", "").strip()
            safe_subject = subject.replace("\r", " ").replace("\n", " ")
            msg = EmailMessage()
            msg["From"] = settings.SMTP_FROM_EMAIL
            msg["To"] = safe_recipient
            msg["Subject"] = safe_subject
            msg.set_content(body_text)
            await aiosmtplib.send(
                msg,
                hostname=settings.SMTP_HOST,
                port=settings.SMTP_PORT,
                username=settings.SMTP_USER or None,
                password=settings.SMTP_PASSWORD or None,
                start_tls=settings.SMTP_USE_TLS,
                timeout=10,
            )
            status_str = "sent"
        except Exception as exc:
            logger.warning("SMTP dispatch failed; recorded in email_logs: %s", type(exc).__name__)
            status_str = "failed"
    else:
        logger.info("[EMAIL OUTBOX] To=%s Status=logged", _mask_email(recipient_email))

    # Store only a redacted summary (never persist verification/reset tokens, OTPs, or full PII in DB logs)
    safe_preview = "[REDACTED_OUTBOX_BODY]"
    db.add(
        EmailLog(
            recipient_email=_mask_email(recipient_email),
            subject=subject.split("—")[0].strip()[:200],
            body_preview=safe_preview,
            status=status_str,
        )
    )
