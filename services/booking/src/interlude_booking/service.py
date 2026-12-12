import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from interlude_booking.catalog import CatalogClient
from interlude_booking.models import IdempotencyRecord, Reservation, ReservationEvent
from interlude_booking.schemas import ReservationCreate, ReservationView, SeatAvailability
from interlude_common.http import APIError


def request_hash(payload: ReservationCreate) -> str:
    canonical = json.dumps(payload.model_dump(), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def lock_id(user_id: str, key: str) -> int:
    # Stable across processes/replicas. Python's hash() is deliberately unsuitable here.
    value = json.dumps([user_id, key], separators=(",", ":")).encode()
    return int.from_bytes(hashlib.blake2b(value, digest_size=8).digest(), signed=True)


def stored_result(session: Session, user_id: str, key: str, fingerprint: str):
    record = session.get(IdempotencyRecord, (user_id, key))
    if record is None:
        return None
    if record.request_hash != fingerprint:
        raise APIError(409, "idempotency_conflict", "This key was used with a different request.")
    return record.response_status, record.response_body, True


def create_reservation(
    session: Session,
    catalog: CatalogClient,
    payload: ReservationCreate,
    user_id: str,
    key: str,
    request_id: str,
) -> tuple[int, dict, bool]:
    fingerprint = request_hash(payload)
    # Replays must still work while Catalog is unavailable. No network call holds a DB lock.
    with session.begin():
        existing = stored_result(session, user_id, key, fingerprint)
    if existing:
        return existing

    catalog.validate_seat(payload.event_id, payload.seat_id, request_id)
    with session.begin():
        # Serializes only requests with the same user/key, including across API replicas.
        session.execute(
            text("SELECT pg_advisory_xact_lock(:lock_id)"), {"lock_id": lock_id(user_id, key)}
        )
        existing = stored_result(session, user_id, key, fingerprint)
        if existing:
            return existing
        now = datetime.now(UTC)
        reservation = Reservation(
            id=uuid4(),
            user_id=user_id,
            event_id=payload.event_id,
            seat_id=payload.seat_id,
            status="CONFIRMED",
            created_at=now,
        )
        try:
            # A savepoint lets us persist a deterministic seat conflict in the outer transaction.
            with session.begin_nested():
                session.add(reservation)
                session.flush()
        except IntegrityError as exc:
            if (
                getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
                != "uq_active_seat"
            ):
                raise
            status, body = (
                409,
                {"error": {"code": "seat_taken", "message": "Seat is already booked."}},
            )
        else:
            status, body = 201, ReservationView.model_validate(reservation).model_dump(mode="json")
            session.add(
                ReservationEvent(reservation_id=reservation.id, status="CONFIRMED", occurred_at=now)
            )
        session.add(
            IdempotencyRecord(
                user_id=user_id,
                key=key,
                request_hash=fingerprint,
                response_status=status,
                response_body=body,
                created_at=now,
            )
        )
    # Leaving session.begin() commits BOTH booking and replay data before any successful response.
    return status, body, False


def get_reservation(session: Session, reservation_id: UUID, user_id: str) -> ReservationView:
    with session.begin():
        reservation = session.scalar(
            select(Reservation).where(
                Reservation.id == reservation_id, Reservation.user_id == user_id
            )
        )
        if reservation is None:
            raise APIError(404, "reservation_not_found", "Reservation does not exist.")
        return ReservationView.model_validate(reservation)


def get_by_key(session: Session, user_id: str, key: str) -> tuple[int, dict]:
    with session.begin():
        record = session.get(IdempotencyRecord, (user_id, key))
        if record is None:
            raise APIError(404, "key_not_found", "No completed operation exists for this key.")
        return record.response_status, record.response_body


def cancel_reservation(session: Session, reservation_id: UUID, user_id: str) -> ReservationView:
    with session.begin():
        reservation = session.scalar(
            select(Reservation)
            .where(Reservation.id == reservation_id, Reservation.user_id == user_id)
            .with_for_update()
        )
        if reservation is None:
            raise APIError(404, "reservation_not_found", "Reservation does not exist.")
        if reservation.status == "CONFIRMED":
            reservation.status = "CANCELLED"
            reservation.cancelled_at = datetime.now(UTC)
            session.add(
                ReservationEvent(
                    reservation_id=reservation.id,
                    status="CANCELLED",
                    occurred_at=reservation.cancelled_at,
                )
            )
        result = ReservationView.model_validate(reservation)
    return result


def seat_availability(
    session: Session, catalog: CatalogClient, event_id: str, request_id: str
) -> list[SeatAvailability]:
    seats = catalog.seat_map(event_id, request_id)
    with session.begin():
        occupied = set(
            session.scalars(
                select(Reservation.seat_id).where(
                    Reservation.event_id == event_id, Reservation.status == "CONFIRMED"
                )
            )
        )
    return [
        SeatAvailability(
            **seat.model_dump(), status="BOOKED" if seat.id in occupied else "AVAILABLE"
        )
        for seat in seats
    ]
