from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.exc import OperationalError

from interlude_booking.app import create_app

pytestmark = pytest.mark.integration


def create(client, headers, payload):
    return client.post("/api/v1/reservations", headers=headers, json=payload)


def test_create_availability_cancel_and_history(client, headers, payload, clean_database):
    path = "/api/v1/events/live-jazz/seats"
    assert client.get(path).json()[0]["status"] == "AVAILABLE"
    response = create(client, headers, payload)
    assert response.status_code == 201
    reservation = response.json()
    assert reservation["status"] == "CONFIRMED"
    assert client.get(path).json()[0]["status"] == "BOOKED"
    location = f"/api/v1/reservations/{reservation['id']}"
    assert client.get(location, headers=headers).json() == reservation
    cancelled = client.post(f"{location}/cancel", headers=headers)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"
    assert cancelled.json()["cancelled_at"] is not None
    assert client.post(f"{location}/cancel", headers=headers).json() == cancelled.json()
    assert client.get(path).json()[0]["status"] == "AVAILABLE"
    with clean_database.connect() as connection:
        assert connection.scalars(
            text("SELECT status FROM reservation_events ORDER BY id")
        ).all() == ["CONFIRMED", "CANCELLED"]
    new = create(client, {**headers, "Idempotency-Key": "new-key"}, payload)
    assert new.status_code == 201
    assert new.json()["id"] != reservation["id"]


def test_replay_and_lookup_after_lost_response(client, headers, payload, catalog_state):
    first = create(client, headers, payload)
    catalog_state.failing = True
    replay = create(client, headers, payload)
    assert replay.status_code == 201
    assert replay.json() == first.json()
    assert replay.headers["Idempotency-Replayed"] == "true"
    lookup = client.get("/api/v1/reservations/by-key/test-key", headers=headers)
    assert lookup.json() == {"original_status": 201, "result": first.json()}
    assert (
        client.get(f"/api/v1/reservations/{first.json()['id']}", headers=headers).status_code == 200
    )
    assert client.get("/health/ready").status_code == 200


def test_same_key_different_payload_conflicts(client, headers, payload):
    assert create(client, headers, payload).status_code == 201
    result = create(client, headers, {**payload, "seat_id": "A02"})
    assert result.status_code == 409
    assert result.json()["error"]["code"] == "idempotency_conflict"


def test_keys_scoped_by_user_and_ownership(client, headers, payload):
    first = create(client, headers, payload)
    other = {**headers, "X-User-ID": "other-user"}
    path = f"/api/v1/reservations/{first.json()['id']}"
    assert client.get(path, headers=other).status_code == 404
    assert client.post(f"{path}/cancel", headers=other).status_code == 404
    assert client.get("/api/v1/reservations/by-key/test-key", headers=other).status_code == 404
    assert create(client, other, {**payload, "seat_id": "A02"}).status_code == 201


def test_replay_is_original_creation_result_after_cancellation(client, headers, payload):
    first = create(client, headers, payload)
    path = f"/api/v1/reservations/{first.json()['id']}"
    client.post(f"{path}/cancel", headers=headers)
    replay = create(client, headers, payload)
    assert replay.json() == first.json()
    assert client.get(path, headers=headers).json()["status"] == "CANCELLED"


def test_seat_conflict_is_durable_even_after_seat_becomes_free(client, headers, payload):
    first = create(client, headers, payload)
    second_headers = {**headers, "Idempotency-Key": "conflict-key"}
    assert create(client, second_headers, payload).status_code == 409
    client.post(f"/api/v1/reservations/{first.json()['id']}/cancel", headers=headers)
    replay = create(client, second_headers, payload)
    assert replay.status_code == 409
    assert replay.headers["Idempotency-Replayed"] == "true"
    assert create(client, {**headers, "Idempotency-Key": "fresh-key"}, payload).status_code == 201


@pytest.mark.parametrize(
    "changed, code",
    [
        ({"seat_id": "Z99"}, "seat_not_found"),
        ({"event_id": "missing"}, "event_not_found"),
    ],
)
def test_nonexistent_seat_or_event_creates_nothing(
    client, headers, payload, clean_database, changed, code
):
    response = create(client, headers, {**payload, **changed})
    assert response.status_code == 404
    assert response.json()["error"]["code"] == code
    with clean_database.connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM reservations")) == 0


@pytest.mark.parametrize(
    "request_headers, body",
    [
        ({}, {"event_id": "live-jazz", "seat_id": "A01"}),
        (
            {"X-User-ID": "user", "Idempotency-Key": "key"},
            {"event_id": "live-jazz", "seat_id": "../"},
        ),
        (
            {"X-User-ID": "user", "Idempotency-Key": "key"},
            {"event_id": "live-jazz", "seat_id": "A01", "unexpected": True},
        ),
    ],
)
def test_invalid_requests_are_400(client, request_headers, body):
    response = create(client, request_headers, body)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_request"
    assert response.json()["request_id"] == response.headers["X-Request-ID"]


def test_catalog_outage_returns_503_without_persisting_success(
    client,
    headers,
    payload,
    catalog_state,
    clean_database,
):
    catalog_state.failing = True
    response = create(client, headers, payload)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "catalog_unavailable"
    assert response.headers["Retry-After"] == "1"
    assert client.get("/api/v1/events/live-jazz/seats").status_code == 503
    with clean_database.connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM idempotency_records")) == 0
        assert connection.scalar(text("SELECT count(*) FROM reservations")) == 0
    catalog_state.failing = False
    assert create(client, headers, payload).status_code == 201


def test_two_api_instances_cannot_double_book(
    client,
    booking_settings,
    catalog_state,
    headers,
    payload,
    clean_database,
):
    second_app = create_app(booking_settings, httpx.MockTransport(catalog_state.handle))
    with TestClient(second_app) as second:
        barrier = Barrier(12)

        def book(index):
            barrier.wait(timeout=10)
            return create(
                client if index % 2 else second,
                {**headers, "Idempotency-Key": f"race-{index}"},
                payload,
            )

        with ThreadPoolExecutor(max_workers=12) as pool:
            responses = list(pool.map(book, range(12)))
    assert sorted(response.status_code for response in responses) == [201] + [409] * 11
    with clean_database.connect() as connection:
        assert (
            connection.scalar(text("SELECT count(*) FROM reservations WHERE status='CONFIRMED'"))
            == 1
        )
        assert connection.scalar(text("SELECT count(*) FROM idempotency_records")) == 12


def test_concurrent_same_key_returns_one_result_across_instances(
    client,
    booking_settings,
    catalog_state,
    headers,
    payload,
    clean_database,
):
    with TestClient(
        create_app(booking_settings, httpx.MockTransport(catalog_state.handle))
    ) as second:
        barrier = Barrier(10)

        def book(index):
            barrier.wait(timeout=10)
            return create(client if index % 2 else second, headers, payload)

        with ThreadPoolExecutor(max_workers=10) as pool:
            responses = list(pool.map(book, range(10)))
    assert {response.status_code for response in responses} == {201}
    assert len({response.json()["id"] for response in responses}) == 1
    with clean_database.connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM reservations")) == 1
        assert connection.scalar(text("SELECT count(*) FROM idempotency_records")) == 1
        assert connection.scalar(text("SELECT count(*) FROM reservation_events")) == 1


def test_state_survives_application_restart(
    client, booking_settings, headers, payload, catalog_state
):
    first = create(client, headers, payload)
    client.app.state.engine.dispose()
    catalog_state.failing = True
    with TestClient(
        create_app(booking_settings, httpx.MockTransport(catalog_state.handle))
    ) as restarted:
        assert (
            restarted.get(f"/api/v1/reservations/{first.json()['id']}", headers=headers).json()
            == first.json()
        )
        assert create(restarted, headers, payload).json() == first.json()


def test_failure_at_commit_does_not_confirm_or_leave_partial_data(
    client,
    headers,
    payload,
    clean_database,
):
    injected = []

    def fail_commit(connection):
        if connection.scalar(text("SELECT count(*) FROM idempotency_records")):
            injected.append(True)
            raise OperationalError("COMMIT", None, Exception("Injected commit failure"))

    event.listen(client.app.state.engine, "commit", fail_commit)
    try:
        response = create(client, headers, payload)
    finally:
        event.remove(client.app.state.engine, "commit", fail_commit)
    assert response.status_code == 503
    assert injected == [True]
    with clean_database.connect() as connection:
        for table in ("reservations", "idempotency_records", "reservation_events"):
            assert connection.scalar(text(f"SELECT count(*) FROM {table}")) == 0
    assert create(client, headers, payload).status_code == 201
