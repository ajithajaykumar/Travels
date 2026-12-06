from email.message import EmailMessage
import logging

import aiosmtplib
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import EmailLog

settings = get_settings()
logger = logging.getLogger("aurelia.email")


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
            msg = EmailMessage()
            msg["From"] = settings.SMTP_FROM_EMAIL
            msg["To"] = recipient_email
            msg["Subject"] = subject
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
        logger.info("[EMAIL OUTBOX] To=%s Subject=%s", recipient_email, subject)

    # Store only a redacted preview (never log raw verification/reset secrets in DB logs)
    safe_preview = body_text.split("?token=")[0][:400]
    db.add(
        EmailLog(
            recipient_email=recipient_email,
            subject=subject[:200],
            body_preview=safe_preview,
            status=status_str,
        )
    )
