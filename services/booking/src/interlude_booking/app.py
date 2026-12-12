import logging
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, Header, Path, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from interlude_booking import service
from interlude_booking.catalog import CatalogClient
from interlude_booking.config import Settings
from interlude_booking.db import create_database
from interlude_booking.schemas import EventID, ReservationCreate, ReservationView, SeatAvailability
from interlude_common.http import APIError, configure_http, error_response

UserID = Annotated[str, Header(alias="X-User-ID", pattern=r"^[A-Za-z0-9_-]{1,64}$")]
IdempotencyKey = Annotated[
    str, Header(alias="Idempotency-Key", pattern=r"^[A-Za-z0-9._:-]{1,128}$")
]
LookupKey = Annotated[str, Path(pattern=r"^[A-Za-z0-9._:-]{1,128}$")]
logger = logging.getLogger("interlude.booking")


def database_session(request: Request):
    with request.app.state.sessions() as session:
        yield session


DatabaseSession = Annotated[Session, Depends(database_session)]


def create_app(
    settings: Settings | None = None, catalog_transport: httpx.BaseTransport | None = None
) -> FastAPI:
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine, sessions = create_database(settings)
        app.state.engine = engine
        app.state.sessions = sessions
        with httpx.Client(
            base_url=settings.catalog_url,
            timeout=settings.catalog_timeout_seconds,
            transport=catalog_transport,
            trust_env=False,
            limits=httpx.Limits(max_connections=10, max_keepalive_connections=5),
        ) as client:
            app.state.catalog = CatalogClient(client)
            try:
                yield
            finally:
                engine.dispose()

    app = FastAPI(title="Interlude Booking", version="0.1.0", lifespan=lifespan)
    configure_http(app, "booking")

    @app.exception_handler(SQLAlchemyError)
    async def handle_database_error(request: Request, exc: SQLAlchemyError):
        # Do not expose the DSN, SQL parameters or database error details.
        logger.warning(
            "database_error type=%s request_id=%s", type(exc).__name__, request.state.request_id
        )
        return error_response(
            request, 503, "database_unavailable", "Database is temporarily unavailable."
        )

    @app.get("/health/ready", tags=["health"])
    def ready(session: DatabaseSession):
        with session.begin():
            revision = session.scalar(text("SELECT version_num FROM alembic_version"))
            if revision != "0001":
                raise APIError(
                    503, "schema_not_ready", "Apply database migrations before serving traffic."
                )
        # Catalog intentionally does not gate readiness: existing bookings/replays don't need it.
        return {"status": "ready", "service": "booking"}

    @app.get(
        "/api/v1/events/{event_id}/seats", response_model=list[SeatAvailability], tags=["seats"]
    )
    def seats(event_id: EventID, request: Request, session: DatabaseSession):
        return service.seat_availability(
            session, request.app.state.catalog, event_id, request.state.request_id
        )

    @app.post(
        "/api/v1/reservations",
        response_model=ReservationView,
        status_code=201,
        tags=["reservations"],
    )
    def create(
        payload: ReservationCreate,
        request: Request,
        session: DatabaseSession,
        user_id: UserID,
        key: IdempotencyKey,
    ):
        status, body, replayed = service.create_reservation(
            session, request.app.state.catalog, payload, user_id, key, request.state.request_id
        )
        if status >= 400:
            body = {**body, "request_id": request.state.request_id}
        return JSONResponse(
            status_code=status,
            content=body,
            headers={"Idempotency-Replayed": str(replayed).lower()},
        )

    @app.get("/api/v1/reservations/by-key/{key}", tags=["reservations"])
    def by_key(key: LookupKey, user_id: UserID, session: DatabaseSession):
        status, body = service.get_by_key(session, user_id, key)
        return {"original_status": status, "result": body}

    @app.get(
        "/api/v1/reservations/{reservation_id}",
        response_model=ReservationView,
        tags=["reservations"],
    )
    def get(reservation_id: UUID, user_id: UserID, session: DatabaseSession):
        return service.get_reservation(session, reservation_id, user_id)

    @app.post(
        "/api/v1/reservations/{reservation_id}/cancel",
        response_model=ReservationView,
        tags=["reservations"],
    )
    def cancel(reservation_id: UUID, user_id: UserID, session: DatabaseSession):
        return service.cancel_reservation(session, reservation_id, user_id)

    return app
