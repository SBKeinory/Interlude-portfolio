"""Export both HTTP contracts without starting services or connecting to the database."""

import json
from pathlib import Path

from interlude_booking.app import create_app as create_booking
from interlude_catalog.app import create_app as create_catalog


def main() -> None:
    destination = Path(__file__).resolve().parents[1] / "docs" / "api"
    destination.mkdir(parents=True, exist_ok=True)
    for name, factory in (("catalog", create_catalog), ("booking", create_booking)):
        (destination / f"{name}.openapi.json").write_text(
            json.dumps(factory().openapi(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )


if __name__ == "__main__":
    main()
