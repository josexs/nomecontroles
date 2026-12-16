"""Admin proxy hardening: origin-secret trust, real-IP rate limiting, no-store.

Covers (without running real ingestions):
- direct requests keep using ``request.client.host`` even with forged headers;
- ``x-real-ip`` is honoured only with a valid ``x-origin-secret``;
- malformed/absent IPs fall back safely;
- the secret comparison is timing-safe and fail-closed;
- the rate-limit policy itself is unchanged (10 attempts / 300 s defaults);
- every admin response carries ``Cache-Control: private, no-store``,
  including all error paths (401/403/404/409/422/429/503);
- public endpoints stay cacheable (no header forced).
"""

from __future__ import annotations

import hmac
import secrets

import pytest
from fastapi.testclient import TestClient

from nomecontroles_api.api.app import ADMIN_NO_STORE_VALUE, create_app
from nomecontroles_api.core.admin_auth import (
    parse_proxy_client_ip,
    proxy_secret_matches,
)
from nomecontroles_api.core.admin_auth import hash_password
from nomecontroles_api.core.config import Settings

# Generated per test run: no fixed credential lives in the test source.
TEST_PASSWORD = secrets.token_urlsafe(24)
PASSWORD_HASH = hash_password(TEST_PASSWORD)
PROXY_SECRET = secrets.token_urlsafe(32)

REAL_IP = "203.0.113.7"
REAL_IP_V6 = "2001:db8::1"


def _make_app(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        MONGODB_URI="",
        CORS_ORIGINS="http://localhost:3100,http://127.0.0.1:3100",
        ADMIN_USERNAME="admin",
        ADMIN_PASSWORD_HASH=PASSWORD_HASH,
    )
    base.update(overrides)
    return create_app(Settings(**base))


def _login(client: TestClient, password=TEST_PASSWORD, **headers):
    return client.post(
        "/api/v1/admin/login",
        json={"username": "admin", "password": password},
        headers=headers or None,
    )


def _limiter_hits(app):
    return dict(app.state.admin_limiter._hits)


def _assert_no_store(res):
    assert res.headers.get("cache-control") == ADMIN_NO_STORE_VALUE == "private, no-store"


# --- proxy_secret_matches unit tests ------------------------------------------


def test_secret_matches_valid():
    assert proxy_secret_matches(PROXY_SECRET, expected_secret=PROXY_SECRET) is True


def test_secret_matches_wrong_and_missing():
    assert proxy_secret_matches("wrong-value", expected_secret=PROXY_SECRET) is False
    assert proxy_secret_matches("", expected_secret=PROXY_SECRET) is False
    assert proxy_secret_matches(None, expected_secret=PROXY_SECRET) is False


def test_secret_matches_fail_closed_without_configured_secret():
    # Incomplete configuration can never enable header trust.
    assert proxy_secret_matches(PROXY_SECRET, expected_secret="") is False
    assert proxy_secret_matches("anything", expected_secret="") is False


def test_secret_comparison_is_timing_safe(monkeypatch):
    calls = []
    real_compare = hmac.compare_digest

    def spy(a, b):
        calls.append((a, b))
        return real_compare(a, b)

    monkeypatch.setattr(hmac, "compare_digest", spy)
    assert proxy_secret_matches(PROXY_SECRET, expected_secret=PROXY_SECRET) is True
    assert proxy_secret_matches("x", expected_secret=PROXY_SECRET) is False
    # Both compared as UTF-8 bytes through hmac.compare_digest.
    assert calls, "hmac.compare_digest must be the comparison primitive"
    for a, b in calls:
        assert isinstance(a, bytes) and isinstance(b, bytes)


def test_secret_value_never_rendered():
    settings = Settings(_env_file=None, PROXY_ORIGIN_SECRET=PROXY_SECRET)
    assert PROXY_SECRET not in repr(settings)
    assert PROXY_SECRET not in str(settings)
    assert settings.model_dump()["proxy_origin_secret"] == PROXY_SECRET


# --- parse_proxy_client_ip unit tests ------------------------------------------


@pytest.mark.parametrize("value", ["203.0.113.7", "10.0.0.1", "::1", "2001:db8::1", "  203.0.113.7  "])
def test_parse_proxy_ip_accepts_valid(value):
    assert parse_proxy_client_ip(value) == value.strip()


@pytest.mark.parametrize(
    "value",
    [None, "", "   ", "not-an-ip", "999.999.999.999", "1.2.3.4:5678", "1.2.3.4, 5.6.7.8",
     "x" * 65, "1.2.3.4/24", "::ffff:1.2.3.4:extra"],
)
def test_parse_proxy_ip_rejects_malformed(value):
    assert parse_proxy_client_ip(value) is None


# --- _client_ip / rate-limit key integration tests -------------------------------


def test_direct_request_ignores_forged_ip_headers():
    app = _make_app()
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/admin/login",
            json={"username": "admin", "password": TEST_PASSWORD + "-wrong"},
            headers={"x-real-ip": "9.9.9.9", "x-forwarded-for": "8.8.8.8"},
        )
        assert res.status_code == 401
        hits = _limiter_hits(app)
        assert "9.9.9.9" not in hits and "8.8.8.8" not in hits
        assert "testclient" in hits


def test_valid_secret_uses_x_real_ip():
    app = _make_app(PROXY_ORIGIN_SECRET=PROXY_SECRET)
    with TestClient(app) as client:
        res = _login(client, password=TEST_PASSWORD + "-wrong",
                     **{"x-origin-secret": PROXY_SECRET, "x-real-ip": REAL_IP})
        assert res.status_code == 401
        assert REAL_IP in _limiter_hits(app)


def test_wrong_secret_ignores_x_real_ip():
    app = _make_app(PROXY_ORIGIN_SECRET=PROXY_SECRET)
    with TestClient(app) as client:
        res = _login(client, password=TEST_PASSWORD + "-wrong",
                     **{"x-origin-secret": "wrong", "x-real-ip": REAL_IP})
        assert res.status_code == 401
        hits = _limiter_hits(app)
        assert REAL_IP not in hits and "testclient" in hits


def test_valid_secret_without_real_ip_falls_back():
    app = _make_app(PROXY_ORIGIN_SECRET=PROXY_SECRET)
    with TestClient(app) as client:
        res = _login(client, password=TEST_PASSWORD + "-wrong",
                     **{"x-origin-secret": PROXY_SECRET})
        assert res.status_code == 401
        assert "testclient" in _limiter_hits(app)


def test_valid_secret_with_malformed_real_ip_falls_back():
    app = _make_app(PROXY_ORIGIN_SECRET=PROXY_SECRET)
    with TestClient(app) as client:
        res = _login(client, password=TEST_PASSWORD + "-wrong",
                     **{"x-origin-secret": PROXY_SECRET, "x-real-ip": "not-an-ip"})
        assert res.status_code == 401
        hits = _limiter_hits(app)
        assert "not-an-ip" not in hits and "testclient" in hits


def test_forwarded_for_is_never_trusted_even_with_secret():
    # Only x-real-ip is eligible, and only through the validator.
    app = _make_app(PROXY_ORIGIN_SECRET=PROXY_SECRET)
    with TestClient(app) as client:
        res = _login(client, password=TEST_PASSWORD + "-wrong",
                     **{"x-origin-secret": PROXY_SECRET, "x-forwarded-for": REAL_IP})
        assert res.status_code == 401
        hits = _limiter_hits(app)
        assert REAL_IP not in hits and "testclient" in hits


def test_rate_limit_policy_unchanged_and_per_ip():
    from nomecontroles_api.core.config import Settings as _S

    defaults = _S(_env_file=None)
    assert defaults.admin_login_max_attempts == 10
    assert defaults.admin_login_window_seconds == 300
    app = _make_app(PROXY_ORIGIN_SECRET=PROXY_SECRET,
                    ADMIN_LOGIN_MAX_ATTEMPTS=3, ADMIN_LOGIN_WINDOW_SECONDS=300)
    with TestClient(app) as client:
        headers_a = {"x-origin-secret": PROXY_SECRET, "x-real-ip": "10.10.10.1"}
        headers_b = {"x-origin-secret": PROXY_SECRET, "x-real-ip": "10.10.10.2"}
        for _ in range(3):
            assert _login(client, password=TEST_PASSWORD + "-wrong", **headers_a).status_code == 401
        assert _login(client, password=TEST_PASSWORD + "-wrong", **headers_a).status_code == 429
        # Other IPs keep their own budget: policy scope is unchanged.
        assert _login(client, password=TEST_PASSWORD + "-wrong", **headers_b).status_code == 401


# --- Cache-Control coverage ------------------------------------------------------


def test_public_endpoints_stay_cacheable():
    app = _make_app()
    with TestClient(app) as client:
        assert "cache-control" not in client.get("/health").headers
        assert "cache-control" not in client.get("/api/v1/incidents?limit=1").headers


def test_login_success_and_failure_are_no_store():
    app = _make_app()
    with TestClient(app) as client:
        _assert_no_store(_login(client))
        _assert_no_store(_login(client, password=TEST_PASSWORD + "-wrong"))


def test_login_403_503_429_are_no_store():
    app = _make_app()
    with TestClient(app) as client:
        res = client.post("/api/v1/admin/login",
                          json={"username": "admin", "password": TEST_PASSWORD},
                          headers={"Origin": "https://evil.example"})
        assert res.status_code == 403
        _assert_no_store(res)
    unconfigured = _make_app(ADMIN_USERNAME="", ADMIN_PASSWORD_HASH="")
    with TestClient(unconfigured) as client:
        res = _login(client)
        assert res.status_code == 503
        _assert_no_store(res)
    limited = _make_app(ADMIN_LOGIN_MAX_ATTEMPTS=1, ADMIN_LOGIN_WINDOW_SECONDS=300)
    with TestClient(limited) as client:
        _login(client, password=TEST_PASSWORD + "-wrong")
        res = _login(client, password=TEST_PASSWORD + "-wrong")
        assert res.status_code == 429
        _assert_no_store(res)


def test_logout_me_overview_are_no_store():
    app = _make_app()
    with TestClient(app) as client:
        assert client.get("/api/v1/admin/me").status_code == 401
        _assert_no_store(client.get("/api/v1/admin/me"))
        assert _login(client).status_code == 200
        _assert_no_store(client.get("/api/v1/admin/me"))
        _assert_no_store(client.get("/api/v1/admin/overview"))
        _assert_no_store(client.post("/api/v1/admin/logout"))
        _assert_no_store(client.post("/api/v1/admin/logout",
                                     headers={"Origin": "https://evil.example"}))


def test_runs_endpoints_are_no_store():
    app = _make_app()
    with TestClient(app) as client:
        _assert_no_store(client.get("/api/v1/admin/runs"))
        assert _login(client).status_code == 200
        _assert_no_store(client.get("/api/v1/admin/runs"))
        res = client.get("/api/v1/admin/runs", params={"status": "bogus"})
        assert res.status_code == 422
        _assert_no_store(res)
        res = client.get("/api/v1/admin/runs/does-not-exist")
        assert res.status_code == 404
        _assert_no_store(res)


def test_ingest_endpoints_are_no_store_without_running_ingestion():
    app = _make_app()
    with TestClient(app) as client:
        res = client.post("/api/v1/admin/ingest/unknown-source")
        assert res.status_code == 401
        _assert_no_store(res)
        assert _login(client).status_code == 200
        # Disabled by policy (default) -> 403, still no-store.
        res = client.post("/api/v1/admin/ingest/unknown-source")
        assert res.status_code == 403
        assert res.json()["error"]["message"] == "Manual ingestion is disabled"
        _assert_no_store(res)
        # Legacy path is no longer a key-gated endpoint: it falls through to the
        # modern session-authenticated route and is rejected by policy (disabled).
        res = client.post("/api/v1/admin/ingest/dgt-incidents")
        assert res.status_code == 403
        assert res.json()["error"]["message"] == "Manual ingestion is disabled"
        _assert_no_store(res)

    # When enabled, unknown source is rejected with 404 and no-store.
    app = _make_app(ADMIN_INGEST_ENABLED=True)
    with TestClient(app) as client:
        assert _login(client).status_code == 200
        res = client.post("/api/v1/admin/ingest/unknown-source")
        assert res.status_code == 404
        _assert_no_store(res)
