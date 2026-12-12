import httpx
from pydantic import TypeAdapter, ValidationError

from interlude_booking.schemas import SeatGeometry
from interlude_common.http import APIError


class CatalogClient:
    def __init__(self, client: httpx.Client):
        self.client = client

    def seat_map(self, event_id: str, request_id: str) -> list[SeatGeometry]:
        try:
            response = self.client.get(
                f"/api/v1/events/{event_id}/seat-map", headers={"X-Request-ID": request_id}
            )
            if response.status_code == 404:
                raise APIError(404, "event_not_found", "Event does not exist.")
            response.raise_for_status()
            seats = TypeAdapter(list[SeatGeometry]).validate_json(response.content)
            if not seats or len({seat.id for seat in seats}) != len(seats):
                raise ValueError("Invalid seat map")
            return seats
        except (httpx.HTTPError, ValidationError, ValueError) as exc:
            raise APIError(
                503, "catalog_unavailable", "Catalog is temporarily unavailable."
            ) from exc

    def validate_seat(self, event_id: str, seat_id: str, request_id: str) -> None:
        if not any(seat.id == seat_id for seat in self.seat_map(event_id, request_id)):
            raise APIError(404, "seat_not_found", "Seat does not exist in this event.")
