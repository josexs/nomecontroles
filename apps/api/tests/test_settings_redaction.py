"""Settings repr redaction (T7C follow-up): secrets never leak via repr/str."""

from nomecontroles_api.core.config import Settings


def _secret_settings() -> Settings:
    return Settings(
        _env_file=None,
        APP_ENV="test",
        MONGODB_URI="mongodb+srv://testuser:s3cr3t-pw@testhost.example.net/nomecontroles",
        MONGODB_DATABASE="nomecontroles",
        ADMIN_USERNAME="admin",
        ADMIN_PASSWORD_HASH="pbkdf2-sha256$210000$abc123$deadbeef-hash-sentinel",
        ADMIN_INGEST_ENABLED=True,
        ADMIN_INGEST_KEY="t0p-s3cret-ingest-key",
    )


def test_repr_hides_mongodb_uri():
    assert "s3cr3t-pw" not in repr(_secret_settings())


def test_repr_hides_admin_password_hash():
    assert "deadbeef-hash-sentinel" not in repr(_secret_settings())


def test_repr_hides_admin_ingest_key():
    assert "t0p-s3cret-ingest-key" not in repr(_secret_settings())


def test_str_hides_secrets_too():
    shown = str(_secret_settings())
    assert "s3cr3t-pw" not in shown
    assert "deadbeef-hash-sentinel" not in shown
    assert "t0p-s3cret-ingest-key" not in shown


def test_bound_method_repr_trap_stays_safe():
    # T7B trap: printing a bound method reprs the whole Settings object.
    shown = repr(_secret_settings().cors_origins_list)
    assert "s3cr3t-pw" not in shown
    assert "deadbeef-hash-sentinel" not in shown
    assert "t0p-s3cret-ingest-key" not in shown


def test_non_sensitive_fields_still_visible():
    shown = repr(_secret_settings())
    assert "app_env='test'" in shown
    assert "api_port=8000" in shown
    assert "mongodb_db='nomecontroles'" in shown
    assert "admin_username='admin'" in shown
    assert "dgt_incidents_poll_interval_seconds=0" in shown


def test_empty_secrets_render_as_empty():
    shown = repr(Settings(_env_file=None, APP_ENV="test", MONGODB_URI=""))
    assert "mongodb_uri=''" in shown
    assert "admin_password_hash=''" in shown


def test_model_dump_still_returns_real_values():
    dumped = _secret_settings().model_dump()
    assert dumped["mongodb_uri"].endswith("@testhost.example.net/nomecontroles")
    assert dumped["admin_password_hash"].startswith("pbkdf2-sha256$")
    assert dumped["admin_ingest_key"] == "t0p-s3cret-ingest-key"
