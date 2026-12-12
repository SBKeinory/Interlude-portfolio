import os
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager

import httpx
import pytest

pytestmark = pytest.mark.integration


@contextmanager
def running_service(module, environment):
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    with tempfile.TemporaryFile(mode="w+") as output:
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                f"{module}:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--no-access-log",
            ],
            env={**os.environ, **environment},
            stdout=output,
            stderr=subprocess.STDOUT,
        )
        try:
            with httpx.Client(
                base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=1
            ) as client:
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        output.seek(0)
                        pytest.fail(f"Service exited during startup: {output.read()}")
                    try:
                        if client.get("/health/ready").status_code == 200:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(0.05)
                else:
                    pytest.fail("Service failed to become ready within 10 seconds")
                yield client, process
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


def test_independent_processes_http_dependency_and_durable_restart(clean_database, database_url):
    headers = {"X-User-ID": "process-user", "Idempotency-Key": "process-key"}
    payload = {"event_id": "live-jazz", "seat_id": "A01"}
    with running_service("interlude_catalog.app", {}) as (catalog, catalog_process):
        environment = {
            "BOOKING_DATABASE_URL": database_url,
            "BOOKING_CATALOG_URL": str(catalog.base_url),
        }
        assert len(catalog.get("/api/v1/events").json()) == 3
        with running_service("interlude_booking.app", environment) as (booking, _):
            first = booking.post("/api/v1/reservations", headers=headers, json=payload)
            assert first.status_code == 201
            catalog_process.terminate()
            catalog_process.wait(timeout=5)
            # Stop only Catalog. Booking must still read/replay committed data.
            assert booking.get("/health/ready").status_code == 200
            assert (
                booking.post("/api/v1/reservations", headers=headers, json=payload).json()
                == first.json()
            )
            unavailable = booking.post(
                "/api/v1/reservations",
                headers={**headers, "Idempotency-Key": "new-key"},
                json={**payload, "seat_id": "A02"},
            )
            assert unavailable.status_code == 503
            assert unavailable.json()["error"]["code"] == "catalog_unavailable"
        # A new operating-system process reuses the same DB with Catalog still stopped.
        with running_service("interlude_booking.app", environment) as (booking, _):
            saved = booking.get(f"/api/v1/reservations/{first.json()['id']}", headers=headers)
            assert saved.json() == first.json()
            assert (
                booking.post("/api/v1/reservations", headers=headers, json=payload).json()
                == first.json()
            )
