FROM python:3.12-slim-bookworm

WORKDIR /app

COPY requirements.lock .

RUN python -m pip install --no-cache-dir -r requirements.lock

COPY pyproject.toml .
COPY services/ services/
COPY libs/ libs/
COPY alembic.ini .

RUN python -m pip install --no-cache-dir --no-deps .

RUN groupadd --gid 10001 appuser \
    && useradd --uid 10001 --gid 10001 --no-create-home appuser

USER 10001:10001

EXPOSE 8002

CMD ["uvicorn", "interlude_booking.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8002"]