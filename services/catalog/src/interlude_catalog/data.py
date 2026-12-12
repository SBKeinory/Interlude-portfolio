from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict


class Seat(BaseModel):
    model_config = ConfigDict(frozen=True)
    id: str
    row: str
    number: int


class Event(BaseModel):
    model_config = ConfigDict(frozen=True)
    id: str
    title: str
    description: str
    starts_at: datetime
    venue: str


EVENTS = (
    Event(
        id="live-jazz",
        title="Вечер джаза",
        description="Демонстрационный концерт",
        starts_at=datetime(2027, 3, 12, 16, tzinfo=UTC),
        venue="Малый зал",
    ),
    Event(
        id="chamber-music",
        title="Камерная музыка",
        description="Демонстрационная программа",
        starts_at=datetime(2027, 3, 19, 16, tzinfo=UTC),
        venue="Камерный зал",
    ),
    Event(
        id="indie-night",
        title="Инди-вечер",
        description="Демонстрационный фестиваль",
        starts_at=datetime(2027, 3, 26, 16, tzinfo=UTC),
        venue="Клубный зал",
    ),
)
SEATS = tuple(
    Seat(id=f"{row}{number:02}", row=row, number=number) for row in "ABC" for number in range(1, 11)
)
