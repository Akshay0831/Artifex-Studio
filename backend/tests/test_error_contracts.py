import json

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.exceptions import HTTPException
from starlette.requests import Request

from utils.api_error_handler import APIError, create_error_response, handle_http_exceptions
from utils.error_handling import custom_exception_handler
from utils.monitoring import LoggingMiddleware
from middleware.error_handler import ErrorHandlerMiddleware


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/test",
            "headers": [],
            "query_string": b"",
            "server": ("test", 80),
            "client": ("test", 1234),
            "scheme": "http",
        }
    )


def test_unhandled_route_error_is_sanitized_and_has_a_request_reference():
    app = FastAPI()
    app.add_middleware(LoggingMiddleware)
    app.add_exception_handler(Exception, custom_exception_handler)

    @app.get("/failure")
    async def fail():
        raise RuntimeError("private traceback detail")

    @app.get("/http-failure")
    async def fail_with_http_error():
        raise HTTPException(status_code=500, detail="private HTTP detail")

    @app.get("/not-found")
    async def missing_route():
        raise HTTPException(status_code=404, detail="missing resource")

    app.add_exception_handler(HTTPException, handle_http_exceptions)

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.get("/failure")
        http_response = client.get("/http-failure")
        not_found_response = client.get("/not-found")
    payload = response.json()
    http_payload = http_response.json()

    assert response.status_code == 500
    assert "private traceback detail" not in response.text
    assert payload["error"]["request_id"] == response.headers["X-Request-ID"]
    assert payload["error"]["message"] == "The server could not complete this request."
    assert http_response.status_code == 500
    assert "private HTTP detail" not in http_response.text
    assert http_payload["error"]["request_id"] == http_response.headers["X-Request-ID"]
    assert not_found_response.status_code == 404
    assert not_found_response.json() == {"detail": "missing resource"}
    assert not_found_response.headers["X-Request-ID"]


def test_api_error_5xx_hides_provider_details_and_has_a_request_reference():
    response = create_error_response(
        APIError(
            error_type="external_api_error",
            message="Provider failed",
            detail="private provider response",
            status_code=500,
            additional_data={"external_error": "private provider response"},
        ),
        _request(),
    )
    payload = json.loads(response.body)

    assert response.status_code == 500
    assert "private provider response" not in response.body.decode("utf-8")
    assert payload["error"]["request_id"] == response.headers["X-Request-ID"]
    assert payload["error"]["type"] == "internal_error"


def test_legacy_error_middleware_does_not_return_exception_details():
    app = FastAPI()
    app.add_middleware(ErrorHandlerMiddleware, max_retries=1)

    @app.get("/failure")
    async def fail():
        raise RuntimeError("private middleware detail")

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.get("/failure")
    payload = response.json()

    assert response.status_code == 500
    assert "private middleware detail" not in response.text
    assert payload["request_id"] == response.headers["X-Request-ID"]
    assert payload["error"] == "The server could not complete this request."
