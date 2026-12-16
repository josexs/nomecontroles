from __future__ import annotations

import secrets
import time

import pytest
from fastapi.testclient import TestClient

from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.admin_auth import (
    AdminSessionStore,
    LoginRateLimiter,
    hash_password,
    verify_password,
)
from nomecontroles_api.core.config import Settings

# Generated per test run: no fixed credential lives in the test source.
# The hash derives from the same generated value, so login coverage
# is unchanged and runs never share credentials with each other.
TEST_PASSWORD = secrets.token_urlsafe(24)
PASSWORD_HASH = hash_password(TEST_PASSWORD)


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


def _login(client: TestClient, username="admin", password=TEST_PASSWORD):
    return client.post("/api/v1/admin/login", json={"username": username, "password": password})


# --- password hashing -------------------------------------------------------


def test_hash_roundtrip_and_wrong_password():
    assert verify_password(TEST_PASSWORD, PASSWORD_HASH) is True
    assert verify_password(TEST_PASSWORD + "-wrong", PASSWORD_HASH) is False


def test_verify_rejects_malformed_records():
    assert verify_password(TEST_PASSWORD, "not-a-record") is False
    assert verify_password(TEST_PASSWORD, "") is False
    assert verify_password("x" * 600, PASSWORD_HASH) is False


def test_hash_password_rejects_empty():
    with pytest.raises(ValueError):
        hash_password("")


# --- session store ----------------------------------------------------------


def test_session_store_expiry_and_revoke():
    store = AdminSessionStore()
    token = store.create("admin", ttl_seconds=60, now=1000.0)
    assert store.get(token, now=1010.0) == "admin"
    assert store.get(token, now=2000.0) is None  # expired, purged
    token2 = store.create("admin", ttl_seconds=60, now=1000.0)
    store.revoke(token2)
    assert store.get(token2, now=1010.0) is None
    assert store.get(None) is None
    assert store.get("bogus") is None


def test_rate_limiter_sliding_window():
    limiter = LoginRateLimiter(max_attempts=3, window_seconds=60)
    assert limiter.allowed("1.2.3.4", now=0.0) is True
    limiter.register("1.2.3.4", now=0.0)
    limiter.register("1.2.3.4", now=1.0)
    limiter.register("1.2.3.4", now=2.0)
    assert limiter.allowed("1.2.3.4", now=3.0) is False
    # Other IPs unaffected; window expiry restores the budget.
    assert limiter.allowed("5.6.7.8", now=3.0) is True
    assert limiter.allowed("1.2.3.4", now=100.0) is True


# --- login / logout / me ----------------------------------------------------


def test_login_valid_sets_secure_cookie():
    app = _make_app()
    with TestClient(app) as client:
        res = _login(client)
        assert res.status_code == 200
        body = res.json()["data"]
        assert body == {"username": "admin", "authenticated": True}
        cookie = res.headers.get("set-cookie", "")
        assert "nome_admin_session=" in cookie
        assert "HttpOnly" in cookie
        assert "SameSite=lax" in cookie
        # Non-production: no Secure flag (plain-http local dev stays usable).
        assert "Secure" not in cookie


def test_login_invalid_password_rejected_without_detail():
    app = _make_app()
    with TestClient(app) as client:
        res = _login(client, password=TEST_PASSWORD + "-wrong")
        assert res.status_code == 401
        body = res.text
        assert "Invalid credentials" in body
        assert TEST_PASSWORD not in body
        assert "admin" not in body.replace("Invalid credentials", "")
        assert PASSWORD_HASH not in body


def test_login_unknown_user_same_response_as_wrong_password():
    app = _make_app()
    with TestClient(app) as client:
        res_unknown = _login(client, username="nobody", password=TEST_PASSWORD)
        res_wrong = _login(client, username="admin", password=TEST_PASSWORD + "-wrong")
        assert res_unknown.status_code == res_wrong.status_code == 401
        assert res_unknown.json() == res_wrong.json()


def test_login_unconfigured_returns_503():
    app = _make_app(ADMIN_USERNAME="", ADMIN_PASSWORD_HASH="")
    with TestClient(app) as client:
        res = _login(client)
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "http_error"


def test_login_rate_limited_after_budget():
    app = _make_app(ADMIN_LOGIN_MAX_ATTEMPTS=3, ADMIN_LOGIN_WINDOW_SECONDS=300)
    with TestClient(app) as client:
        for _ in range(3):
            res = _login(client, password=TEST_PASSWORD + "-wrong")
            assert res.status_code == 401
        res = _login(client, password=TEST_PASSWORD + "-wrong")
        assert res.status_code == 429
        assert "Too many login attempts" in res.text
        assert TEST_PASSWORD not in res.text


def test_login_rejects_disallowed_origin():
    app = _make_app()
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/admin/login",
            json={"username": "admin", "password": TEST_PASSWORD},
            headers={"Origin": "https://evil.example"},
        )
        assert res.status_code == 403


def test_me_requires_auth_and_accepts_session():
    app = _make_app()
    with TestClient(app) as client:
        assert client.get("/api/v1/admin/me").status_code == 401
        assert _login(client).status_code == 200
        res = client.get("/api/v1/admin/me")
        assert res.status_code == 200
        assert res.json()["data"]["username"] == "admin"


def test_logout_invalidates_session_and_is_idempotent():
    app = _make_app()
    with TestClient(app) as client:
        assert _login(client).status_code == 200
        assert client.get("/api/v1/admin/me").status_code == 200
        res = client.post("/api/v1/admin/logout")
        assert res.status_code == 200
        assert res.json()["data"]["authenticated"] is False
        # Server-side token revoked: the (now stale) cookie no longer works.
        assert client.get("/api/v1/admin/me").status_code == 401
        # Logging out again without a session still succeeds.
        assert client.post("/api/v1/admin/logout").status_code == 200


def test_protected_overview_rejects_anonymous():
    app = _make_app()
    with TestClient(app) as client:
        res = client.get("/api/v1/admin/overview")
        assert res.status_code == 401
        assert PASSWORD_HASH not in res.text
