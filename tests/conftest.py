import os

import httpx
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.engine import make_url

from interlude_booking.app import create_app as create_booking
from interlude_booking.config import Settings
from interlude_booking.db import create_database
from interlude_catalog.app import create_app as create_catalog


@pytest.fixture(scope="session")
def database_url():
    value = os.environ.get("TEST_DATABASE_URL")
    if not value:
        pytest.skip("Set TEST_DATABASE_URL to a dedicated PostgreSQL database ending in _test")
    if not (make_url(value).database or "").endswith("_test"):
        raise pytest.UsageError(
            "TEST_DATABASE_URL database name must end in _test; tests erase its tables"
        )
    return value


@pytest.fixture(scope="session")
def database_engine(database_url):
    previous = os.environ.get("BOOKING_DATABASE_URL")
    os.environ["BOOKING_DATABASE_URL"] = database_url
    try:
        command.upgrade(Config("alembic.ini"), "head")
    finally:
        if previous is None:
            os.environ.pop("BOOKING_DATABASE_URL", None)
        else:
            os.environ["BOOKING_DATABASE_URL"] = previous
    engine, _ = create_database(Settings(database_url=database_url))
    yield engine
    engine.dispose()


@pytest.fixture
def clean_database(database_engine):
    # Only the explicitly supplied *_test database is touched. Do not run with pytest-xdist.
    with database_engine.begin() as connection:
        connection.execute(
            text("TRUNCATE reservation_events, idempotency_records, reservations RESTART IDENTITY")
        )
    return database_engine


@pytest.fixture
def catalog_state():
    with TestClient(create_catalog()) as catalog:

        class CatalogState:
            failing = False
            requests = []

            def handle(self, request: httpx.Request):
                self.requests.append(request)
                if self.failing:
                    raise httpx.ConnectError("Injected test failure", request=request)
                response = catalog.get(request.url.path, headers=dict(request.headers))
                return httpx.Response(
                    response.status_code, content=response.content, headers=dict(response.headers)
                )

        yield CatalogState()


@pytest.fixture
def booking_settings(database_url):
    return Settings(database_url=database_url, catalog_url="http://catalog.test")


@pytest.fixture
def booking_app(clean_database, booking_settings, catalog_state):
    return create_booking(booking_settings, httpx.MockTransport(catalog_state.handle))


@pytest.fixture
def client(booking_app):
    with TestClient(booking_app) as client:
        yield client


@pytest.fixture
def headers():
    return {"X-User-ID": "demo-user", "Idempotency-Key": "test-key"}


@pytest.fixture
def payload():
    return {"event_id": "live-jazz", "seat_id": "A01"}
