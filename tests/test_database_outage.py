from fastapi.testclient import TestClient

from interlude_booking.app import create_app
from interlude_booking.config import Settings


def test_database_outage_keeps_process_alive_and_returns_controlled_errors():
    settings = Settings(
        database_url="postgresql+psycopg://demo:secret@127.0.0.1:1/missing",
        database_connect_timeout_seconds=1,
    )
    with TestClient(create_app(settings)) as client:
        assert client.get("/health/live").status_code == 200
        assert client.get("/health/ready").status_code == 503
        response = client.post(
            "/api/v1/reservations",
            json={"event_id": "live-jazz", "seat_id": "A01"},
            headers={"X-User-ID": "user", "Idempotency-Key": "key"},
        )
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "database_unavailable"
        assert "secret" not in response.text
        assert "CONFIRMED" not in response.text
        assert client.get("/metrics").status_code == 200
