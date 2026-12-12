from fastapi import FastAPI

from interlude_catalog.data import EVENTS, SEATS, Event, Seat
from interlude_common.http import APIError, configure_http


def create_app() -> FastAPI:
    app = FastAPI(title="Interlude Catalog", version="0.1.0")
    configure_http(app, "catalog")

    def find_event(event_id: str) -> Event:
        event = next((event for event in EVENTS if event.id == event_id), None)
        if event is None:
            raise APIError(404, "event_not_found", "Event does not exist.")
        return event

    @app.get("/api/v1/events", response_model=list[Event], tags=["events"])
    def events():
        return EVENTS

    @app.get("/api/v1/events/{event_id}", response_model=Event, tags=["events"])
    def event(event_id: str):
        return find_event(event_id)

    @app.get("/api/v1/events/{event_id}/seat-map", response_model=list[Seat], tags=["events"])
    def seat_map(event_id: str):
        find_event(event_id)
        return SEATS

    @app.get("/health/ready", tags=["health"])
    def ready():
        return {"status": "ready", "service": "catalog"}

    return app
