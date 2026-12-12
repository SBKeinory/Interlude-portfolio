from uuid import UUID

from fastapi.testclient import TestClient

from interlude_catalog.app import create_app


def test_catalog_and_seat_geometry():
    with TestClient(create_app()) as client:
        events = client.get("/api/v1/events").json()
        assert len(events) == 3
        for event in events:
            assert client.get(f"/api/v1/events/{event['id']}").json() == event
            seats = client.get(f"/api/v1/events/{event['id']}/seat-map").json()
            assert len(seats) == 30
            assert len({seat["id"] for seat in seats}) == 30
            assert all("status" not in seat for seat in seats)


def test_missing_event_returns_consistent_error():
    with TestClient(create_app()) as client:
        for path in ["/api/v1/events/missing", "/api/v1/events/missing/seat-map"]:
            response = client.get(path, headers={"X-Request-ID": "trace-123"})
            assert response.status_code == 404
            assert response.json()["error"]["code"] == "event_not_found"
            assert response.json()["request_id"] == response.headers["X-Request-ID"] == "trace-123"


def test_health_and_bounded_metric_labels():
    with TestClient(create_app()) as client:
        assert client.get("/health/live").status_code == 200
        assert client.get("/health/ready").status_code == 200
        client.get("/api/v1/events/private-user-input")
        client.get("/random-user-input")
        metrics = client.get("/metrics")
        assert metrics.status_code == 200
        assert "interlude_http_requests_total" in metrics.text
        assert 'route="/api/v1/events/{event_id}"' in metrics.text
        assert 'route="unmatched"' in metrics.text
        assert "private-user-input" not in metrics.text
        assert "random-user-input" not in metrics.text
        assert "text/plain" in metrics.headers["content-type"]


def test_untrusted_request_id_is_replaced():
    with TestClient(create_app()) as client:
        response = client.get("/health/live", headers={"X-Request-ID": "x" * 1000})
        assert UUID(response.headers["X-Request-ID"])
