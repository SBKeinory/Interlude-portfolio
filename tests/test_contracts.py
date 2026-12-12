import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from interlude_booking.app import create_app
from interlude_booking.catalog import CatalogClient
from interlude_booking.config import Settings
from interlude_booking.schemas import ReservationCreate
from interlude_booking.service import lock_id, request_hash
from interlude_common.http import APIError


def test_openapi_describes_actual_error_contract():
    with TestClient(create_app()) as client:
        schema = client.get("/openapi.json").json()
    operation = schema["paths"]["/api/v1/reservations"]["post"]
    assert "422" not in operation["responses"]
    assert {"201", "400", "404", "409", "503"} <= set(operation["responses"])
    assert {parameter["name"] for parameter in operation["parameters"]} == {
        "X-User-ID",
        "Idempotency-Key",
    }


@pytest.mark.parametrize("url", ["sqlite:///test.db", "postgresql+asyncpg://localhost/test"])
def test_only_postgres_psycopg_is_supported(url):
    with pytest.raises(ValidationError):
        Settings(database_url=url)


def test_fingerprints_and_locks_are_stable_and_scoped():
    first = ReservationCreate(event_id="live-jazz", seat_id="A01")
    assert request_hash(first) == request_hash(
        ReservationCreate(seat_id="A01", event_id="live-jazz")
    )
    assert request_hash(first) != request_hash(
        ReservationCreate(event_id="live-jazz", seat_id="A02")
    )
    assert lock_id("alice", "key") == lock_id("alice", "key")
    assert lock_id("alice", "key") != lock_id("bob", "key")


@pytest.mark.parametrize(
    "status, body",
    [
        (500, {}),
        (200, {"invalid": "schema"}),
        (200, []),
        (200, [{"id": "A01", "row": "A", "number": 1}] * 2),
    ],
)
def test_bad_catalog_responses_fail_closed(status, body):
    with httpx.Client(
        base_url="http://catalog",
        transport=httpx.MockTransport(lambda request: httpx.Response(status, json=body)),
    ) as http:
        with pytest.raises(APIError) as error:
            CatalogClient(http).validate_seat("live-jazz", "A01", "trace")
        assert error.value.status == 503


def test_catalog_timeout_does_not_retry_and_propagates_trace_id():
    requests = []

    def timeout(request):
        requests.append(request)
        raise httpx.ReadTimeout("Injected timeout", request=request)

    with httpx.Client(base_url="http://catalog", transport=httpx.MockTransport(timeout)) as http:
        with pytest.raises(APIError) as error:
            CatalogClient(http).validate_seat("live-jazz", "A01", "trace-123")
    assert error.value.status == 503
    assert len(requests) == 1
    assert requests[0].headers["X-Request-ID"] == "trace-123"
