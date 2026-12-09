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
    DATABASE_URL: str | None = None
    MIGRATION_DATABASE_URL: str | None = None

    JWT_SECRET_KEY: str
    MFA_ENCRYPTION_KEY: str
    CSRF_SECRET_KEY: str

    ACCESS_TOKEN_EXPIRE_SECONDS: int = 900
    REFRESH_TOKEN_EXPIRE_SECONDS: int = 604800
    ADMIN_REAUTH_EXPIRE_SECONDS: int = 300
    ADMIN_AUTH_REQUIRED: bool = True
    ADMIN_MFA_REQUIRED: bool = True

    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"
    COOKIE_DOMAIN: str = ""

    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    REDIS_URL: str = ""
    RATE_LIMIT_LOGIN_PER_MIN: int = 5
    RATE_LIMIT_API_PER_MIN: int = 120

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "concierge@aurelia-motorcade.example"
    SMTP_USE_TLS: bool = True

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
