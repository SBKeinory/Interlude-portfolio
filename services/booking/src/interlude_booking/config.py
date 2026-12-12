from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="BOOKING_", env_file=".env", extra="ignore")
    database_url: str = "postgresql+psycopg://interlude:interlude@127.0.0.1:5432/interlude"
    catalog_url: str = "http://127.0.0.1:8001"
    catalog_timeout_seconds: float = Field(default=2, gt=0, le=30)
    database_connect_timeout_seconds: int = Field(default=3, ge=1, le=30)
    database_statement_timeout_ms: int = Field(default=4000, ge=100, le=60000)
    database_lock_timeout_ms: int = Field(default=3000, ge=100, le=60000)

    @field_validator("database_url")
    @classmethod
    def require_postgres(cls, value: str) -> str:
        url = make_url(value)
        if url.drivername not in {"postgresql", "postgresql+psycopg"}:
            raise ValueError("Use a PostgreSQL database with the psycopg driver.")
        return url.set(drivername="postgresql+psycopg").render_as_string(hide_password=False)

    @field_validator("catalog_url")
    @classmethod
    def require_http_url(cls, value: str) -> str:
        from urllib.parse import urlparse

        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("Catalog URL must be an HTTP(S) URL.")
        return value.rstrip("/")
