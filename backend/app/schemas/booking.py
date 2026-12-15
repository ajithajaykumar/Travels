import re
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Any, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, UUID4, field_validator, model_validator

from app.schemas.auth import StrictSchema


TripType = Literal["local", "outstation", "airport"]
CabinPreference = Literal["AC", "Non-AC"]
BookingStatus = Literal[
    "pending",
    "confirmed",
    "assigned",
    "in_progress",
    "completed",
    "cancelled",
    "rejected",
]


class RouteCoordinates(StrictSchema):
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)


class PlaceSearchRequest(StrictSchema):
    query: str = Field(min_length=3, max_length=255)


class GeocodedPlace(RouteCoordinates):
    label: str = Field(min_length=2, max_length=255)


class BookingRouteInput(StrictSchema):
    pickup_coordinates: RouteCoordinates | None = None
    destination_coordinates: RouteCoordinates | None = None


class QuotePreviewRequest(BookingRouteInput):
    trip_type: TripType
    vehicle_id: UUID
    destination_id: Optional[UUID] = None
    pickup_location: str | None = Field(default=None, min_length=3, max_length=255)
    destination: str | None = Field(default=None, min_length=2, max_length=255)
    travel_date: date
    return_date: Optional[date] = None
    pickup_time: time
    cabin_preference: CabinPreference | None = None

    @model_validator(mode="after")
    def validate_dates(self) -> "QuotePreviewRequest":
        if self.return_date and self.return_date < self.travel_date:
            raise ValueError("Return date cannot be earlier than travel date")
        return self


class BookingCreateRequest(BookingRouteInput):
    trip_type: TripType
    pickup_location: str = Field(min_length=3, max_length=255)
    destination: str = Field(min_length=2, max_length=255)
    destination_id: Optional[UUID] = None
    travel_date: date
    return_date: Optional[date] = None
    pickup_time: time
    passengers: int = Field(ge=1, le=16)
    vehicle_id: UUID
    customer_name: str = Field(min_length=2, max_length=120)
    customer_phone: str = Field(min_length=6, max_length=32)
    customer_email: EmailStr
    cabin_preference: CabinPreference | None = None
    requirements: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("customer_phone")
    @classmethod
    def check_phone(cls, v: str) -> str:
        if not re.match(r"^[+\d\s\-()]{6,32}$", v):
            raise ValueError("Invalid phone number format")
        return v

    @model_validator(mode="after")
    def validate_dates(self) -> "BookingCreateRequest":
        if self.travel_date < date.today():
            raise ValueError("Travel date cannot be in the past")
        if self.return_date and self.return_date < self.travel_date:
            raise ValueError("Return date cannot be earlier than travel date")
        return self


class CabRequestCreate(BookingCreateRequest):
    request_id: UUID4
    local_hours: int | None = Field(default=None, ge=1, le=24)
    route_estimate_token: str | None = Field(default=None, max_length=1024)

    @model_validator(mode="after")
    def validate_cab_request(self) -> "CabRequestCreate":
        india_time = timezone(timedelta(hours=5, minutes=30))
        if datetime.combine(self.travel_date, self.pickup_time, tzinfo=india_time) <= datetime.now(india_time):
            raise ValueError("Choose a pickup time in the future (India time).")
        if self.trip_type == "local" and self.local_hours is None:
            raise ValueError("Enter how many hours you need the cab.")
        if not 8 <= sum(char.isdecimal() for char in self.customer_phone) <= 15:
            raise ValueError("Enter a valid mobile number.")
        return self


class CabRequestReceipt(BaseModel):
    booking_reference: str
    mobile_dispatch_status: str = "not_configured"


class RouteEstimate(BaseModel):
    distance_km: float = Field(gt=0, le=20000, allow_inf_nan=False)
    duration_minutes: int = Field(gt=0)
    coordinates: list[tuple[float, float]] = Field(min_length=2, max_length=5000)


class QuotePreviewOut(BaseModel):
    quoted_price: Decimal | None
    currency: str
    ac_surcharge: Decimal = Decimal("0")
    route: RouteEstimate | None = None
    route_estimate_token: str | None = None
    standard_route: bool = False


class BookingCancelRequest(StrictSchema):
    reason: str = Field(min_length=3, max_length=300)


class BookingLookupRequest(StrictSchema):
    booking_reference: str = Field(min_length=6, max_length=32)
    customer_phone: str = Field(min_length=6, max_length=32)


class BookingPhoneOtpRequest(StrictSchema):
    customer_phone: str = Field(min_length=8, max_length=32)


class BookingPhoneOtpChallengeOut(BaseModel):
    challenge_id: str
    expires_in_seconds: int = 300
    message: str


class BookingPhoneLookupRequest(StrictSchema):
    customer_phone: str = Field(min_length=8, max_length=32)
    challenge_id: str = Field(min_length=16, max_length=128)
    otp_code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class BookingHistoryPhoneSearch(StrictSchema):
    customer_phone: str = Field(min_length=8, max_length=32, pattern=r"^[+0-9 ()-]+$")
    saved_references: list[Annotated[str, Field(min_length=6, max_length=32)]] = Field(default_factory=list, max_length=20)


class BookingReferenceSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    booking_reference: str
    travel_date: date
    pickup_time: time
    trip_type: str
    status: str
    created_at: datetime


class BookingReferenceRecoveryRequest(StrictSchema):
    customer_email: EmailStr


class ReviewCreateRequest(StrictSchema):
    booking_id: Optional[UUID] = None
    author_title: str = Field(default="Private Client", min_length=2, max_length=120)
    rating: int = Field(ge=1, le=5)
    title: str = Field(min_length=3, max_length=160)
    comment: str = Field(min_length=10, max_length=1500)


class VehicleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    slug: str
    name: str
    category: str
    tagline: str
    passenger_capacity: int
    luggage_capacity: int
    hourly_rate: Decimal
    daily_rate: Decimal
    airport_flat_rate: Decimal
    per_km_rate: Decimal
    ac_surcharge: Decimal
    osrm_per_km_rate: Decimal | None
    is_available: bool
    featured: bool
    image_url: str
    gallery_urls: list[str]
    specs: dict[str, Any]
    sort_order: int


class DriverSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    full_name: str
    phone: str
    languages: str
    experience_years: int
    status: str


class DestinationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    slug: str
    name: str
    region: str
    distance_km: int
    estimated_duration: str
    starting_price: Decimal
    summary: str
    image_url: str
    is_active: bool
    sort_order: int


class StatusHistoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    from_status: Optional[str]
    to_status: str
    note: Optional[str]
    created_at: datetime


class BookingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    booking_reference: str
    customer_id: Optional[UUID]
    vehicle_id: UUID
    driver_id: Optional[UUID]
    destination_id: Optional[UUID]
    trip_type: str
    pickup_location: str
    destination_text: str
    travel_date: date
    return_date: Optional[date]
    pickup_time: time
    passengers: int
    customer_name: str
    customer_phone: str
    customer_email: str
    requirements: Optional[str]
    quoted_price: Decimal | None
    currency: str
    status: str
    rejection_reason: Optional[str]
    cancellation_reason: Optional[str]
    created_at: datetime
    updated_at: datetime
    vehicle: Optional[VehicleOut] = None
    driver: Optional[DriverSummaryOut] = None
    status_history: list[StatusHistoryOut] = []


class PublicVehicleSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    category: str
    image_url: str


class PublicBookingLookupOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    booking_reference: str
    trip_type: str
    pickup_location: str
    destination_text: str
    travel_date: date
    return_date: Optional[date]
    pickup_time: time
    passengers: int
    quoted_price: Decimal | None
    currency: str
    status: str
    rejection_reason: Optional[str]
    cancellation_reason: Optional[str]
    created_at: datetime
    updated_at: datetime
    vehicle: Optional[PublicVehicleSummaryOut] = None
    driver: Optional[DriverSummaryOut] = None
    status_history: list[StatusHistoryOut] = []


class ReviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    author_name: str
    author_title: str
    rating: int
    title: str
    comment: str
    is_published: bool
    created_at: datetime
