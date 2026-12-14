import logging
import re
from typing import Optional

import httpx

from app.core.config import get_settings

settings = get_settings()
logger = logging.getLogger("uvicorn.error")


def normalize_phone_digits(phone: str, default_cc: str = "91") -> str:
    """Normalize a phone string into E.164 digits without a leading plus sign."""
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 10:
        return f"{default_cc}{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"{default_cc}{digits[1:]}"
    return digits


def mask_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) <= 4:
        return "****"
    return f"***{digits[-4:]}"


async def _dispatch_mobile_message(
    *,
    normalized_phone: str,
    message_text: str,
    booking_reference: str,
    template_params: Optional[list[str]] = None,
) -> str:
    if settings.WHATSAPP_CLOUD_TOKEN and settings.WHATSAPP_PHONE_NUMBER_ID:
        url = f"https://graph.facebook.com/v21.0/{settings.WHATSAPP_PHONE_NUMBER_ID}/messages"
        if settings.WHATSAPP_TEMPLATE_BOOKING_REF and template_params:
            payload: dict = {
                "messaging_product": "whatsapp",
                "to": normalized_phone,
                "type": "template",
                "template": {
                    "name": settings.WHATSAPP_TEMPLATE_BOOKING_REF,
                    "language": {"code": "en"},
                    "components": [
                        {
                            "type": "body",
                            "parameters": [{"type": "text", "text": p} for p in template_params],
                        }
                    ],
                },
            }
        else:
            payload = {
                "messaging_product": "whatsapp",
                "to": normalized_phone,
                "type": "text",
                "text": {"preview_url": False, "body": message_text},
            }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.post(
                    url,
                    json=payload,
                    headers={"Authorization": f"Bearer {settings.WHATSAPP_CLOUD_TOKEN}"},
                )
            if 200 <= res.status_code < 300:
                return "sent"
            logger.warning("WhatsApp Cloud API returned status %s for booking %s", res.status_code, booking_reference)
            return "failed"
        except Exception as exc:
            logger.warning("WhatsApp Cloud API dispatch failed (%s)", type(exc).__name__)
            return "failed"

    if settings.WHATSAPP_BRIDGE_URL:
        bridge_url = settings.WHATSAPP_BRIDGE_URL.rstrip("/")
        headers = {"x-bridge-secret": settings.WHATSAPP_BRIDGE_SECRET} if settings.WHATSAPP_BRIDGE_SECRET else {}
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                res = await client.post(
                    f"{bridge_url}/send",
                    json={
                        "to": normalized_phone,
                        "message": message_text,
                        "reference": booking_reference,
                    },
                    headers=headers,
                )
            if 200 <= res.status_code < 300:
                logger.info(
                    "[WHATSAPP BRIDGE] Sent From=%s To=%s Ref=%s",
                    settings.ADMIN_WHATSAPP_NUMBER,
                    mask_phone(normalized_phone),
                    booking_reference,
                )
                return "sent"
            if res.status_code == 409:
                logger.warning(
                    "[WHATSAPP BRIDGE] Device not linked for %s (Ref=%s, To=%s)",
                    settings.ADMIN_WHATSAPP_NUMBER,
                    booking_reference,
                    mask_phone(normalized_phone),
                )
                return "needs_linking"
            logger.warning("WhatsApp bridge returned status %s for booking %s", res.status_code, booking_reference)
            return "failed"
        except Exception as exc:
            logger.warning("WhatsApp bridge unreachable (%s)", type(exc).__name__)

    if settings.FAST2SMS_API_KEY:
        local_10 = normalized_phone[-10:] if len(normalized_phone) >= 10 else normalized_phone
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.post(
                    "https://www.fast2sms.com/dev/bulkV2",
                    json={"route": "q", "message": message_text, "language": "english", "numbers": local_10},
                    headers={"authorization": settings.FAST2SMS_API_KEY},
                )
            if 200 <= res.status_code < 300:
                return "sent"
            logger.warning("Fast2SMS returned status %s for booking %s", res.status_code, booking_reference)
            return "failed"
        except Exception as exc:
            logger.warning("Fast2SMS dispatch failed (%s)", type(exc).__name__)
            return "failed"

    logger.info(
        "[MOBILE OUTBOX] To=%s Ref=%s Status=provider_not_configured",
        mask_phone(normalized_phone),
        booking_reference,
    )
    return "not_configured"


async def send_booking_lookup_otp(*, customer_phone: str, otp_code: str) -> str:
    """Dispatch a single-use 6-digit lookup OTP without ever writing the OTP or full phone into logs."""
    normalized = normalize_phone_digits(customer_phone, settings.WHATSAPP_DEFAULT_COUNTRY_CODE)
    if not normalized:
        return "invalid_phone"
    message_text = (
        f"Your KGR Travels verification code is {otp_code}. "
        "It expires in 5 minutes. Do not share this code with anyone."
    )
    return await _dispatch_mobile_message(
        normalized_phone=normalized,
        message_text=message_text,
        booking_reference="otp_challenge",
        template_params=[otp_code],
    )


async def send_booking_reference_to_mobile(
    *,
    customer_phone: str,
    customer_name: str,
    booking_reference: str,
    vehicle_name: str,
    travel_date: str,
    pickup_time: str,
) -> str:
    """Automatically dispatch the booking reference to the customer's mobile via WhatsApp/SMS."""
    normalized = normalize_phone_digits(customer_phone, settings.WHATSAPP_DEFAULT_COUNTRY_CODE)
    if not normalized:
        return "invalid_phone"

    message_text = (
        f"Hello {customer_name}, your KGR Travels booking request is received. "
        f"Reference ID: {booking_reference}. "
        f"Car: {vehicle_name} on {travel_date} at {pickup_time}."
    )
    return await _dispatch_mobile_message(
        normalized_phone=normalized,
        message_text=message_text,
        booking_reference=booking_reference,
        template_params=[customer_name, booking_reference, travel_date, vehicle_name],
    )


async def send_booking_status_whatsapp(
    *,
    customer_phone: str,
    customer_name: str,
    booking_reference: str,
    status_label: str,
    pickup_location: str,
    destination_text: str,
    travel_date: str,
    pickup_time: str,
    vehicle_name: str,
    driver_name: Optional[str] = None,
    driver_phone: Optional[str] = None,
) -> str:
    """Automatically send booking confirmation/status details to the customer via WhatsApp."""
    normalized = normalize_phone_digits(customer_phone, settings.WHATSAPP_DEFAULT_COUNTRY_CODE)
    if not normalized:
        return "invalid_phone"

    parts = [
        f"Hello {customer_name}, KGR Travels update for {booking_reference}:",
        f"Status: {status_label}",
        f"Route: {pickup_location} -> {destination_text}",
        f"Pickup: {travel_date} at {pickup_time}",
        f"Car: {vehicle_name}",
    ]
    if driver_name:
        parts.append(f"Driver: {driver_name}" + (f" ({driver_phone})" if driver_phone else ""))

    return await _dispatch_mobile_message(
        normalized_phone=normalized,
        message_text="\n".join(parts),
        booking_reference=booking_reference,
    )
