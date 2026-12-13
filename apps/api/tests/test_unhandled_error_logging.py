from __future__ import annotations

import logging

from fastapi.testclient import TestClient
from starlette.requests import Request

from nomecontroles_api.api.app import _safe_endpoint_identifier, create_app
from nomecontroles_api.core.config import Settings

SENSITIVE_URL = "https://user:pass123@example.test/path?token=SECRET"
FORBIDDEN = ("SECRET", "pass123", "token=", "https://", "user:pass123@")


def _make_app():
    app = create_app(
        Settings(
            _env_file=None,
            APP_ENV="test",
            DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
            DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
            MONGODB_URI="",
        )
    )

    @app.get("/boom")
    def boom():
        raise RuntimeError(f"downstream call failed: {SENSITIVE_URL}")

    return app


def _request(path: str = "/boom", query: bytes = b"") -> Request:
    scope = {
        "type": "http",
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": query,
        "root_path": "",
        "headers": [],
        "client": ("testclient", 123),
        "server": ("testserver", 80),
    }
    return Request(scope)


def test_unhandled_exception_returns_generic_500():
    app = _make_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        res = client.get("/boom", params={"token": "SECRET"})

    assert res.status_code == 500
    body = res.json()
    assert body["error"]["code"] == "internal_error"
    assert body["error"]["message"] == "Internal server error"
    text = res.text
    for value in FORBIDDEN:
        assert value not in text


def test_unhandled_exception_logs_are_sanitized_without_traceback(caplog):
    app = _make_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        with caplog.at_level(logging.DEBUG):
            res = client.get("/boom", params={"token": "SECRET"})

    assert res.status_code == 500

    unhandled = [r for r in caplog.records if "unhandled_error" in r.getMessage()]
    assert unhandled, "expected the safe unhandled_error log record"

    for rec in unhandled:
        message = rec.getMessage()
        for value in FORBIDDEN:
            assert value not in message
        # Safe diagnostics only: endpoint identifier + exception type + code.
        assert "endpoint=/boom" in message
        assert "error_type=RuntimeError" in message
        assert "code=internal_error" in message
        # No traceback / exception payload attached to the record.
        assert rec.exc_info is None
        assert rec.exc_text is None

    # Application loggers must never leak the sensitive values, and no record
    # may carry a traceback/exc_info. (The `httpx` logger of the test client
    # itself records the request URL we sent on purpose; it is not app code.)
    for rec in caplog.records:
        assert rec.exc_info is None
        assert rec.exc_text is None
        if not rec.name.startswith("nomecontroles_api"):
            continue
        message = rec.getMessage()
        for value in FORBIDDEN:
            assert value not in message
        assert "Traceback (most recent call last)" not in message


def test_endpoint_identifier_prefers_route_template():
    class _Route:
        path = "/api/v1/incidents/{incident_id}"

    scope = _request("/api/v1/incidents/abc123", b"token=SECRET").scope
    scope["route"] = _Route()

    assert _safe_endpoint_identifier(Request(scope)) == "/api/v1/incidents/{incident_id}"


def test_endpoint_identifier_never_logs_user_controlled_path():
    # No matched route and no endpoint: the real path is never logged, even if
    # it contains user-controlled identifiers or tokens.
    identifier = _safe_endpoint_identifier(_request("/search", b"token=SECRET&q=1"))
    assert identifier == "unmatched_endpoint"

    identifier = _safe_endpoint_identifier(_request("/user:pass123@example.test/path", b""))
    assert identifier == "unmatched_endpoint"
    assert "pass123" not in identifier
    assert "user:pass123@" not in identifier

    # Still bounded even for very long unmatched paths (fixed identifier).
    identifier = _safe_endpoint_identifier(_request("/a" * 500, b""))
    assert identifier == "unmatched_endpoint"
    assert len(identifier) <= 200


def test_endpoint_identifier_uses_endpoint_name_when_no_route_template():
    def list_incidents() -> None:  # pragma: no cover - only used for its name
        pass

    scope = _request("/incidents", b"token=SECRET").scope
    scope["endpoint"] = list_incidents

    identifier = _safe_endpoint_identifier(Request(scope))
    assert identifier == "list_incidents"
    assert "token=" not in identifier


def test_unmatched_request_returns_fixed_identifier_and_generic_500(caplog):
    import json

    import anyio

    app = _make_app()
    handler = app.exception_handlers[Exception]

    sensitive_path = "/unmatched/user-pass123-token-SECRET-abc123"
    scope = _request(sensitive_path, b"token=SECRET").scope
    scope.pop("route", None)
    scope.pop("endpoint", None)
    request = Request(scope)
    exc = RuntimeError(f"downstream call failed: {SENSITIVE_URL}")

    with caplog.at_level(logging.DEBUG):
        response = anyio.run(handler, request, exc)

    # The handler keeps returning the generic 500 envelope.
    assert response.status_code == 500
    payload = json.loads(response.body.decode())
    assert payload["error"]["code"] == "internal_error"
    assert payload["error"]["message"] == "Internal server error"
    for value in FORBIDDEN:
        assert value not in response.body.decode()

    # The identifier is fixed and carries no user-controlled path content.
    assert _safe_endpoint_identifier(request) == "unmatched_endpoint"

    unhandled = [r for r in caplog.records if "unhandled_error" in r.getMessage()]
    assert unhandled, "expected the safe unhandled_error log record"
    for rec in unhandled:
        message = rec.getMessage()
        assert "endpoint=unmatched_endpoint" in message
        assert "error_type=RuntimeError" in message
        assert "code=internal_error" in message
        for value in FORBIDDEN:
            assert value not in message
        assert "abc123" not in message
        assert rec.exc_info is None
        assert rec.exc_text is None

    for rec in caplog.records:
        assert rec.exc_info is None
        assert rec.exc_text is None
        if not rec.name.startswith("nomecontroles_api"):
            continue
        message = rec.getMessage()
        for value in FORBIDDEN:
            assert value not in message
