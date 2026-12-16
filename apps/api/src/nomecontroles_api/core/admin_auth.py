"""Private admin authentication: password check, sessions and login rate limiting.

Single-administrator scope (Phase 1). No new infrastructure: sessions live in
process memory and the password verifier uses stdlib PBKDF2 only.

Security notes:
- Passwords are never stored. ``ADMIN_PASSWORD_HASH`` holds a PBKDF2 record
  (``pbkdf2-sha256$<iterations>$<salt_hex>$<hash_hex>``); verification is
  constant-time via ``hmac.compare_digest``.
- Session ids are 256-bit random tokens (``secrets``). The cookie is
  ``HttpOnly`` + ``SameSite=Lax`` (+ ``Secure`` in production). The token
  itself carries no data; it only indexes the server-side store, so logout
  (revocation) takes effect immediately.
- Login attempts are rate limited per client IP (sliding window, in memory).
  Exceeding the budget returns 429 without revealing whether the username or
  the password was wrong.
- Nothing sensitive is logged: no passwords, hashes, tokens or client secrets.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import secrets
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Optional

SESSION_COOKIE_NAME = "nome_admin_session"

#: Request header carrying the reverse-proxy origin secret. Injected by the
#: proxy itself (Vercel route transform, from a private env variable);
#: browsers can never present a valid value.
PROXY_ORIGIN_SECRET_HEADER = "x-origin-secret"

#: Request header carrying the real visitor IP. Only honoured when the
#: proxy origin secret verifies (see ``proxy_secret_matches``); otherwise
#: it is untrusted input and must be ignored.
PROXY_REAL_IP_HEADER = "x-real-ip"

#: Bound on accepted password length. PBKDF2 work scales with the stored
#: iteration count (operator-controlled), but the input buffer itself is
#: bounded so a huge body cannot waste memory before verification.
MAX_PASSWORD_LENGTH = 512


def hash_password(password: str, *, iterations: int = 210_000) -> str:
    """Create a storable ``ADMIN_PASSWORD_HASH`` record for ``password``.

    Helper for initial setup (never called at runtime by the API)::

        python3 -c "from nomecontroles_api.core.admin_auth import hash_password; print(hash_password('...'))"
    """
    if not password:
        raise ValueError("password must not be empty")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2-sha256${iterations}${salt.hex()}${digest.hex()}"


def verify_password(password: str, record: str) -> bool:
    """Constant-time password check against a ``hash_password`` record."""
    try:
        if len(password) > MAX_PASSWORD_LENGTH:
            return False
        algo, iterations_raw, salt_hex, hash_hex = record.split("$", 3)
        if algo != "pbkdf2-sha256":
            return False
        iterations = int(iterations_raw)
        if not 10_000 <= iterations <= 2_000_000:
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        if len(salt) != 16 or len(expected) != 32:
            return False
        candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(candidate, expected)
    except (ValueError, TypeError):
        return False


@dataclass
class _Session:
    username: str
    expires_at: float


class AdminSessionStore:
    """In-process session registry. Single process scope (documented limit)."""

    def __init__(self) -> None:
        self._sessions: dict[str, _Session] = {}

    def create(self, username: str, *, ttl_seconds: int, now: Optional[float] = None) -> str:
        token = secrets.token_urlsafe(32)
        moment = now if now is not None else time.time()
        self._sessions[token] = _Session(username=username, expires_at=moment + ttl_seconds)
        return token

    def get(self, token: str | None, *, now: Optional[float] = None) -> Optional[str]:
        """Return the username for a live session token, else None."""
        if not token:
            return None
        session = self._sessions.get(token)
        if session is None:
            return None
        moment = now if now is not None else time.time()
        if session.expires_at <= moment:
            self._sessions.pop(token, None)
            return None
        return session.username

    def revoke(self, token: str | None) -> None:
        if token:
            self._sessions.pop(token, None)

    def purge_expired(self, *, now: Optional[float] = None) -> int:
        moment = now if now is not None else time.time()
        expired = [t for t, s in self._sessions.items() if s.expires_at <= moment]
        for token in expired:
            del self._sessions[token]
        return len(expired)


def proxy_secret_matches(provided: str | None, *, expected_secret: str) -> bool:
    """Timing-safe check of the reverse-proxy origin secret.

    Returns False when no secret is configured (fail-closed: proxy headers
    are never trusted) or when the presented value is missing/wrong.
    ``hmac.compare_digest`` on UTF-8 bytes never raises on length mismatch.
    """
    if not expected_secret or not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected_secret.encode("utf-8"))


def parse_proxy_client_ip(value: str | None) -> Optional[str]:
    """Return ``value`` when it is a well-formed IPv4/IPv6 address, else None.

    Guards the rate-limiter key against malformed, oversized or otherwise
    unusable header values even after the proxy origin verified. Only
    ``x-real-ip`` (never ``x-forwarded-for`` chains) is eligible, and only
    through this validator.
    """
    if not value:
        return None
    candidate = value.strip()
    if not candidate or len(candidate) > 64:
        return None
    try:
        ipaddress.ip_address(candidate)
    except ValueError:
        return None
    return candidate


@dataclass
class LoginRateLimiter:
    """Sliding-window per-IP limiter for the login endpoint (in memory)."""

    max_attempts: int = 10
    window_seconds: int = 300
    _hits: dict[str, deque[float]] = field(default_factory=dict)

    def allowed(self, client_ip: str, *, now: Optional[float] = None) -> bool:
        moment = now if now is not None else time.time()
        hits = self._hits.get(client_ip)
        if hits is None:
            return True
        while hits and hits[0] <= moment - self.window_seconds:
            hits.popleft()
        if not hits:
            self._hits.pop(client_ip, None)
            return True
        return len(hits) < self.max_attempts

    def register(self, client_ip: str, *, now: Optional[float] = None) -> None:
        moment = now if now is not None else time.time()
        hits = self._hits.setdefault(client_ip, deque())
        while hits and hits[0] <= moment - self.window_seconds:
            hits.popleft()
        hits.append(moment)
