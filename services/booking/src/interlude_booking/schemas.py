from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

EventID = Annotated[str, Field(pattern=r"^[a-z0-9-]{1,64}$")]
SeatID = Annotated[str, Field(pattern=r"^[A-Z][0-9]{2}$")]


class ReservationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: EventID
    seat_id: SeatID


class ReservationView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    user_id: str
    event_id: str
    seat_id: str
    status: Literal["CONFIRMED", "CANCELLED"]
    created_at: datetime
    cancelled_at: datetime | None

    @field_validator("created_at", "cancelled_at")
    @classmethod
    def utc_timestamp(cls, value: datetime | None) -> datetime | None:
        return value.astimezone(UTC) if value is not None else None


class SeatGeometry(BaseModel):
    id: str
    row: str
    number: int


class SeatAvailability(SeatGeometry):
    status: Literal["AVAILABLE", "BOOKED"]
