import re
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas.auth import MIN_PASSWORD_LENGTH, StrictSchema, validate_password_strength


class AdminBookingStatusRequest(StrictSchema):
    status: Literal["confirmed", "assigned", "in_progress", "completed", "cancelled", "rejected"]
    driver_id: Optional[UUID] = None
    vehicle_id: Optional[UUID] = None
    reason: Optional[str] = Field(default=None, max_length=300)
    note: Optional[str] = Field(default=None, max_length=300)


class AdminBookingUpdateRequest(StrictSchema):
    trip_type: Optional[Literal["local", "outstation", "airport"]] = None
    pickup_location: Optional[str] = Field(default=None, min_length=2, max_length=255)
    destination_text: Optional[str] = Field(default=None, min_length=2, max_length=255)
    travel_date: Optional[date] = None
    return_date: Optional[date] = None
    pickup_time: Optional[time] = None
    passengers: Optional[int] = Field(default=None, ge=1, le=20)
    vehicle_id: Optional[UUID] = None
    driver_id: Optional[UUID] = None
    customer_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    customer_phone: Optional[str] = Field(default=None, min_length=6, max_length=32)
    customer_email: Optional[EmailStr] = None
    requirements: Optional[str] = Field(default=None, max_length=1000)
    quoted_price: Optional[Decimal] = Field(default=None, ge=0, le=1000000)
    status: Optional[Literal["pending", "confirmed", "assigned", "in_progress", "completed", "cancelled", "rejected"]] = None
    note: Optional[str] = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def validate_dates(self) -> "AdminBookingUpdateRequest":
        if self.travel_date and self.return_date and self.return_date < self.travel_date:
            raise ValueError("Return date cannot be earlier than travel date")
        return self


class VehicleUpsertRequest(StrictSchema):
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")
    name: str = Field(min_length=2, max_length=140)
    category: str = Field(min_length=2, max_length=64)
    tagline: str = Field(default="", max_length=200)
    passenger_capacity: int = Field(ge=1, le=20)
    luggage_capacity: int = Field(ge=0, le=30)
    hourly_rate: Decimal = Field(ge=0, le=100000)
    daily_rate: Decimal = Field(ge=0, le=500000)
    airport_flat_rate: Decimal = Field(ge=0, le=100000)
    per_km_rate: Decimal = Field(ge=0, le=1000)
    is_available: bool = True
    featured: bool = False
    image_url: str = Field(min_length=1, max_length=500)
    gallery_urls: list[str] = Field(default_factory=list, max_length=10)
    specs: dict[str, Any] = Field(default_factory=dict)
    sort_order: int = Field(default=0, ge=0, le=9999)


class DriverUpsertRequest(StrictSchema):
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=6, max_length=32)
    license_number: str = Field(min_length=3, max_length=64)
    languages: str = Field(default="English", max_length=200)
    experience_years: int = Field(ge=0, le=60)
    status: Literal["available", "on_trip", "off_duty"] = "available"
    avatar_url: Optional[str] = Field(default=None, max_length=500)


class DestinationUpsertRequest(StrictSchema):
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")
    name: str = Field(min_length=2, max_length=140)
    region: str = Field(min_length=2, max_length=120)
    distance_km: int = Field(ge=1, le=20000)
    estimated_duration: str = Field(min_length=2, max_length=64)
    starting_price: Decimal = Field(ge=0, le=500000)
    summary: str = Field(default="", max_length=1000)
    image_url: str = Field(min_length=1, max_length=500)
    is_active: bool = True
    sort_order: int = Field(default=0, ge=0, le=9999)


class PricingRuleUpdateRequest(StrictSchema):
    name: str = Field(min_length=2, max_length=120)
    multiplier: Decimal = Field(ge=Decimal("0.1"), le=Decimal("10.0"))
    min_hours: int = Field(ge=1, le=72)
    night_surcharge_pct: Decimal = Field(ge=0, le=200)
    cancellation_window_hours: int = Field(ge=0, le=168)
    is_active: bool = True


class ContactSettingsUpdateRequest(StrictSchema):
    phone: str = Field(min_length=6, max_length=40)
    whatsapp: str = Field(min_length=6, max_length=40)
    email: EmailStr
    instagram: str = Field(min_length=1, max_length=300)
    instagram_handle: str = Field(min_length=1, max_length=100)
    headquarters: str = Field(min_length=2, max_length=200)
    locations: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("instagram")
    @classmethod
    def check_instagram_url(cls, v: str) -> str:
        if not v.startswith(("https://", "http://")):
            raise ValueError("Instagram URL must begin with https:// or http://")
        return v

    @model_validator(mode="after")
    def sync_locations(self) -> "ContactSettingsUpdateRequest":
        cleaned = [loc.strip() for loc in self.locations if loc and loc.strip()]
        if not cleaned and self.headquarters.strip():
            cleaned = [self.headquarters.strip()]
        self.locations = cleaned
        if cleaned:
            self.headquarters = cleaned[0]
        return self


class ContentSettingsUpdateRequest(StrictSchema):
    brand_name: str = Field(min_length=2, max_length=60)
    hero_eyebrow: str = Field(min_length=2, max_length=120)
    hero_headline: str = Field(min_length=2, max_length=160)
    hero_subheadline: str = Field(min_length=2, max_length=300)
    experiences: list[dict[str, str]] = Field(default_factory=list, max_length=6)


class SystemSettingsUpdateRequest(StrictSchema):
    currency: Literal["INR", "USD", "EUR", "GBP", "CHF"] = "INR"
    default_cancellation_hours: int = Field(ge=0, le=168)
    maintenance_mode: bool = False
    booking_auto_notify_admin: bool = True


class CustomerStatusUpdateRequest(StrictSchema):
    is_active: bool


class AdminCreateRequest(StrictSchema):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=32)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)
    role: Literal["admin", "super_admin"] = "admin"

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)


class AdminUpdateRequest(StrictSchema):
    role: Optional[Literal["admin", "super_admin"]] = None
    is_active: Optional[bool] = None


class ReviewModerateRequest(StrictSchema):
    is_published: bool


class DriverOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    full_name: str
    phone: str
    license_number: str
    languages: str
    experience_years: int
    status: str
    avatar_url: Optional[str]
    created_at: datetime


class PricingRuleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    trip_type: str
    multiplier: Decimal
    min_hours: int
    night_surcharge_pct: Decimal
    cancellation_window_hours: int
    is_active: bool
    updated_at: datetime


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    recipient_role: str
    recipient_user_id: Optional[UUID]
    title: str
    message: str
    category: str
    is_read: bool
    related_booking_id: Optional[UUID]
    created_at: datetime


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    actor_id: Optional[UUID]
    actor_email: Optional[str]
    action: str
    resource_type: str
    resource_id: Optional[str]
    ip_address: Optional[str]
    details: dict[str, Any]
    created_at: datetime
