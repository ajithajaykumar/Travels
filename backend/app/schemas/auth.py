import re
from datetime import datetime
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

MIN_PASSWORD_LENGTH = 8


class StrictSchema(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def validate_password_strength(v: str) -> str:
    if len(v) < MIN_PASSWORD_LENGTH or len(v) > 128:
        raise ValueError(f"Password must be between {MIN_PASSWORD_LENGTH} and 128 characters")
    if not any(char.isupper() for char in v):
        raise ValueError("Password must contain at least one uppercase letter")
    if not any(char.islower() for char in v):
        raise ValueError("Password must contain at least one lowercase letter")
    if not any(char.isdigit() for char in v):
        raise ValueError("Password must contain at least one digit")
    if not any(not char.isalnum() and not char.isspace() for char in v):
        raise ValueError("Password must contain at least one special character")
    return v


class RegisterRequest(StrictSchema):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=6, max_length=32)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)

    @field_validator("phone")
    @classmethod
    def check_phone(cls, v: str) -> str:
        if not re.match(r"^[+\d\s\-()]{6,32}$", v):
            raise ValueError("Invalid phone number format")
        return v


class LoginRequest(StrictSchema):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class MfaVerifyRequest(StrictSchema):
    code: str = Field(min_length=6, max_length=8, pattern=r"^\d{6}$")


class MfaEnrollConfirmRequest(StrictSchema):
    code: str = Field(min_length=6, max_length=8, pattern=r"^\d{6}$")


class MfaRecoveryVerifyRequest(StrictSchema):
    recovery_code: str = Field(min_length=8, max_length=24, pattern=r"^[A-Za-z0-9\-]+$")


class ReauthRequest(StrictSchema):
    password: str = Field(min_length=1, max_length=128)
    totp_code: Optional[str] = Field(default=None, pattern=r"^\d{6}$")


class VerifyEmailRequest(StrictSchema):
    token: str = Field(min_length=16, max_length=200)


class ResendVerificationRequest(StrictSchema):
    email: EmailStr


class ForgotPasswordRequest(StrictSchema):
    email: EmailStr


class ResetPasswordRequest(StrictSchema):
    token: str = Field(min_length=16, max_length=200)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)


class UpdateProfileRequest(StrictSchema):
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=6, max_length=32)

    @field_validator("phone")
    @classmethod
    def check_phone(cls, v: str) -> str:
        if not re.match(r"^[+\d\s\-()]{6,32}$", v):
            raise ValueError("Invalid phone number format")
        return v


class ChangePasswordRequest(StrictSchema):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: EmailStr
    full_name: str
    phone: Optional[str]
    role: str
    is_active: bool
    email_verified: bool
    mfa_enabled: bool
    last_login_at: Optional[datetime]
    created_at: datetime


class AuthResponse(BaseModel):
    user: Optional[UserPublic] = None
    mfa_required: bool = False
    message: str = "OK"
    csrf_token: Optional[str] = None
