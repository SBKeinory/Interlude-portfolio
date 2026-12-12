import logging
import re
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse, Response
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    Counter,
    Histogram,
    generate_latest,
)
from starlette.exceptions import HTTPException

logger = logging.getLogger("interlude.http")
REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")


class APIError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        self.message = message


def error_response(request: Request, status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content={
            "error": {"code": code, "message": message},
            "request_id": getattr(request.state, "request_id", None),
        },
        headers={"Retry-After": "1"} if status == 503 else None,
    )


class RequestMetricsMiddleware:
    def __init__(self, app, requests: Counter, latency: Histogram, service: str):
        self.app = app
        self.requests = requests
        self.latency = latency
        self.service = service

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        candidate = headers.get(b"x-request-id", b"").decode("latin-1")
        request_id = candidate if REQUEST_ID_PATTERN.fullmatch(candidate) else str(uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        status = 500
        started = perf_counter()

        async def send_response(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message.setdefault("headers", []).append((b"x-request-id", request_id.encode()))
            await send(message)

        try:
            await self.app(scope, receive, send_response)
        finally:
            route = getattr(scope.get("route"), "path", "unmatched")
            if route != "/metrics":
                method = (
                    scope["method"]
                    if scope["method"]
                    in {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
                    else "OTHER"
                )
                self.requests.labels(method, route, str(status)).inc()
                self.latency.labels(method, route).observe(perf_counter() - started)
                logger.info(
                    "service=%s method=%s route=%s status=%s request_id=%s",
                    self.service,
                    method,
                    route,
                    status,
                    request_id,
                )


def configure_http(app: FastAPI, service: str) -> None:
    service_logger = logging.getLogger("interlude")
    if not service_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
        service_logger.addHandler(handler)
    service_logger.setLevel(logging.INFO)
    service_logger.propagate = False

    def openapi():
        if app.openapi_schema is None:
            schema = get_openapi(title=app.title, version=app.version, routes=app.routes)
            schema.setdefault("components", {}).setdefault("schemas", {})["APIError"] = {
                "type": "object",
                "required": ["error", "request_id"],
                "properties": {
                    "error": {
                        "type": "object",
                        "required": ["code", "message"],
                        "properties": {"code": {"type": "string"}, "message": {"type": "string"}},
                    },
                    "request_id": {"type": "string"},
                },
            }
            for path in schema["paths"].values():
                for operation in path.values():
                    responses = operation.get("responses", {})
                    responses.pop("422", None)
                    for code, description in {
                        "400": "Invalid request",
                        "404": "Not found",
                        "409": "Conflict",
                        "503": "Dependency unavailable",
                    }.items():
                        responses[code] = {
                            "description": description,
                            "content": {
                                "application/json": {
                                    "schema": {"$ref": "#/components/schemas/APIError"}
                                }
                            },
                        }
            app.openapi_schema = schema
        return app.openapi_schema

    app.openapi = openapi
    registry = CollectorRegistry()
    requests = Counter(
        "interlude_http_requests_total",
        "Completed HTTP requests",
        ["method", "route", "status"],
        registry=registry,
    )
    latency = Histogram(
        "interlude_http_request_duration_seconds",
        "HTTP request duration",
        ["method", "route"],
        registry=registry,
        buckets=(0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10),
    )
    app.add_middleware(
        RequestMetricsMiddleware, requests=requests, latency=latency, service=service
    )

    @app.exception_handler(APIError)
    async def handle_api_error(request: Request, exc: APIError):
        return error_response(request, exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError):
        return error_response(
            request,
            400,
            "invalid_request",
            "Check the request body, path parameters and required headers.",
        )

    @app.exception_handler(HTTPException)
    async def handle_http_error(request: Request, exc: HTTPException):
        return error_response(request, exc.status_code, "http_error", str(exc.detail))

    @app.get("/metrics", include_in_schema=False)
    def metrics():
        return Response(generate_latest(registry), headers={"Content-Type": CONTENT_TYPE_LATEST})

    @app.get("/health/live", tags=["health"])
    def live():
        return {"status": "alive", "service": service}
