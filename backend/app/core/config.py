from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parents[3] / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "Aurelia Motorcade"
    ENVIRONMENT: str = "development"
    DEBUG: bool = False

    POSTGRES_HOST: str = "127.0.0.1"
    POSTGRES_PORT: int = 5433
    POSTGRES_DB: str = "aurelia_db"
    POSTGRES_OWNER_USER: str = "aurelia_owner"
    POSTGRES_OWNER_PASSWORD: str = ""
    POSTGRES_APP_USER: str = "aurelia_app"
    POSTGRES_APP_PASSWORD: str = ""
    POSTGRES_SSLMODE: str = "prefer"
    DB_STATEMENT_TIMEOUT_MS: int = 15000
    DATABASE_URL: str | None = None
    MIGRATION_DATABASE_URL: str | None = None

    JWT_SECRET_KEY: str
    MFA_ENCRYPTION_KEY: str
    CSRF_SECRET_KEY: str

    ACCESS_TOKEN_EXPIRE_SECONDS: int = 900
    REFRESH_TOKEN_EXPIRE_SECONDS: int = 604800
    ADMIN_REAUTH_EXPIRE_SECONDS: int = 300
    ADMIN_AUTH_REQUIRED: bool = True
    ADMIN_MFA_REQUIRED: bool = False

    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"
    COOKIE_DOMAIN: str = ""

    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    ALLOWED_HOSTS: str = "127.0.0.1,localhost,test,testserver"
    TRUST_CF_CONNECTING_IP: bool = False

    REDIS_URL: str = ""
    RATE_LIMIT_LOGIN_PER_MIN: int = 5
    RATE_LIMIT_API_PER_MIN: int = 120
    API_REQUEST_TIMEOUT_SECONDS: int = 30
    BACKUP_ENCRYPTION_KEY: str = ""
    SECURITY_LOG_FILE: str = ""

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "concierge@aurelia-motorcade.example"
    SMTP_USE_TLS: bool = True

    WHATSAPP_CLOUD_TOKEN: str = ""
    WHATSAPP_PHONE_NUMBER_ID: str = ""
    WHATSAPP_TEMPLATE_BOOKING_REF: str = ""
    WHATSAPP_DEFAULT_COUNTRY_CODE: str = "91"
    ADMIN_WHATSAPP_NUMBER: str = "+919385394338"
    WHATSAPP_BRIDGE_URL: str = ""
    WHATSAPP_BRIDGE_SECRET: str = ""
    FAST2SMS_API_KEY: str = ""

    OSRM_BASE_URL: str = ""
    OSRM_PROFILE: str = "driving"
    OSRM_ALLOW_GPS: bool = False
    NOMINATIM_BASE_URL: str = ""
    DEMO_BOOKING_PHONE_LOOKUP: bool = False

    FRONTEND_URL: str = "http://localhost:5173"
    UPLOAD_DIR: str = "/home/finstein-emp/Documents/travel/backend/uploads"
    MAX_UPLOAD_BYTES: int = 5 * 1024 * 1024

    BOOTSTRAP_ADMIN_EMAIL: str = ""
    BOOTSTRAP_ADMIN_PASSWORD: str = ""
    BOOTSTRAP_ADMIN_NAME: str = "Aurelia Director"

    @field_validator("CORS_ORIGINS")
    @classmethod
    def validate_cors_origins(cls, v: str) -> str:
        origins = [o.strip() for o in v.split(",") if o.strip()]
        if "*" in origins:
            raise ValueError("Wildcard '*' CORS origin is forbidden when credentials are enabled")
        return v

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def allowed_host_list(self) -> List[str]:
        return [h.strip() for h in self.ALLOWED_HOSTS.split(",") if h.strip()]

    def production_security_warnings(self) -> List[str]:
        warnings: List[str] = []
        if self.ENVIRONMENT == "production":
            if self.DEBUG:
                warnings.append("DEBUG must be false in production")
            if not self.COOKIE_SECURE:
                warnings.append("COOKIE_SECURE should be true in production")
            if not self.ADMIN_AUTH_REQUIRED:
                warnings.append(
                    "ADMIN_AUTH_REQUIRED must be true in production (false grants unauthenticated admin access)"
                )
            if self.ADMIN_MFA_REQUIRED is False:
                warnings.append("ADMIN_MFA_REQUIRED is false; admin accounts rely on password-only login")
            if len(self.JWT_SECRET_KEY) < 32 or len(self.CSRF_SECRET_KEY) < 32:
                warnings.append("JWT_SECRET_KEY and CSRF_SECRET_KEY must be >= 32 characters")
            if self.POSTGRES_SSLMODE not in {"require", "verify-ca", "verify-full"}:
                warnings.append("POSTGRES_SSLMODE should enforce TLS (require/verify-full) in production")
        return warnings

    @property
    def async_database_url(self) -> str:
        if self.DATABASE_URL:
            return self.DATABASE_URL
        return (
            f"postgresql+asyncpg://{self.POSTGRES_APP_USER}:{self.POSTGRES_APP_PASSWORD}"
            f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )

    @property
    def sync_migration_url(self) -> str:
        if self.MIGRATION_DATABASE_URL:
            return self.MIGRATION_DATABASE_URL
        return (
            f"postgresql+psycopg2://{self.POSTGRES_OWNER_USER}:{self.POSTGRES_OWNER_PASSWORD}"
            f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
