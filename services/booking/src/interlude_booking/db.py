from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from interlude_booking.config import Settings


class Base(DeclarativeBase):
    pass


def create_database(settings: Settings):
    engine = create_engine(
        settings.database_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
        pool_timeout=3,
        connect_args={
            "connect_timeout": settings.database_connect_timeout_seconds,
            "options": (
                f"-c statement_timeout={settings.database_statement_timeout_ms} "
                f"-c lock_timeout={settings.database_lock_timeout_ms} "
                "-c idle_in_transaction_session_timeout=10000 -c timezone=UTC"
            ),
        },
    )
    return engine, sessionmaker(engine, expire_on_commit=False)
