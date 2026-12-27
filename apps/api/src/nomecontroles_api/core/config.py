from __future__ import annotations

from typing import ClassVar

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    #: Field names whose values must never appear in repr/str/logs.
    #: Usernames, hosts, ports and intervals stay visible for diagnostics.
    REDACTED_FIELDS: ClassVar[frozenset[str]] = frozenset(
        {"mongodb_uri", "admin_password_hash", "admin_ingest_key", "proxy_origin_secret"}
    )

    app_env: str = Field(default="development", alias="APP_ENV")
    api_host: str = Field(default="0.0.0.0", alias="API_HOST")
    api_port: int = Field(default=8000, alias="API_PORT")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    cors_origins: str = Field(
        default="http://localhost:3100,http://127.0.0.1:3100",
        alias="CORS_ORIGINS",
    )

    mongodb_uri: str = Field(default="", alias="MONGODB_URI")
    # Canonical database name variable is MONGODB_DATABASE; MONGODB_DB is
    # accepted as a legacy fallback.
    mongodb_db: str = Field(
        default="nomecontroles",
        validation_alias=AliasChoices("MONGODB_DATABASE", "MONGODB_DB"),
    )

    dgt_incidents_url: str = Field(
        default="https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml",
        alias="DGT_INCIDENTS_URL",
    )
    dgt_incidents_timeout_seconds: float = Field(default=20.0, alias="DGT_INCIDENTS_TIMEOUT_SECONDS")
    # Manual-only by default: automatic polling is OFF (0 disables the
    # in-process loop). Set an explicit positive interval to opt in; the
    # first cycle then runs immediately at startup, then every interval.
    dgt_incidents_poll_interval_seconds: int = Field(default=0, alias="DGT_INCIDENTS_POLL_INTERVAL_SECONDS")
    # Unified freshness/lifecycle window (seconds). An incident is "current"
    # only while its last observation is this recent. Default 20 min (1200s)
    # for a 10-min polling cadence (>= 2 missed cycles of margin).
    dgt_incidents_stale_after_seconds: int = Field(default=1200, alias="DGT_INCIDENTS_STALE_AFTER_SECONDS")
    dgt_incidents_max_bytes: int = Field(default=15 * 1024 * 1024, alias="DGT_INCIDENTS_MAX_BYTES")

    # Retention (hours). Unseen/resolved incidents older than these are
    # eligible for physical purge. Never applied to "current" incidents.
    incident_unseen_retention_hours: int = Field(default=48, alias="INCIDENT_UNSEEN_RETENTION_HOURS")
    incident_resolved_retention_hours: int = Field(default=48, alias="INCIDENT_RESOLVED_RETENTION_HOURS")

    # Purge job (independent of ingestion). Disabled by default; safe dry-run.
    incident_purge_enabled: bool = Field(default=False, alias="INCIDENT_PURGE_ENABLED")
    incident_purge_interval_seconds: int = Field(default=600, alias="INCIDENT_PURGE_INTERVAL_SECONDS")
    incident_purge_batch_size: int = Field(default=500, alias="INCIDENT_PURGE_BATCH_SIZE")
    incident_purge_dry_run: bool = Field(default=False, alias="INCIDENT_PURGE_DRY_RUN")

    dgt_cameras_url: str = Field(
        default="https://nap.dgt.es/datex2/v3/dgt/DevicePublication/camaras_datex2_v37.xml",
        alias="DGT_CAMERAS_URL",
    )
    dgt_cameras_timeout_seconds: float = Field(default=20.0, alias="DGT_CAMERAS_TIMEOUT_SECONDS")
    # Manual-only by default (0 disables the loop). Opt in with an explicit
    # positive interval (e.g. 3600 for the roughly hourly DGT catalogue
    # cadence); the first cycle then runs immediately at startup.
    dgt_cameras_poll_interval_seconds: int = Field(default=0, alias="DGT_CAMERAS_POLL_INTERVAL_SECONDS")
    # The DGT camera catalogue is published roughly hourly, so a successful
    # observation stays "live" for 2h by default (configurable per environment).
    # This is the catalogue freshness threshold: it says nothing about the
    # operational availability of any individual camera (always "unknown").
    dgt_cameras_stale_after_seconds: int = Field(default=7200, alias="DGT_CAMERAS_STALE_AFTER_SECONDS")
    dgt_cameras_max_bytes: int = Field(default=15 * 1024 * 1024, alias="DGT_CAMERAS_MAX_BYTES")

    # Camera image availability probe (D2). Disabled by default. Monitors a small
    # curated sample only; never downloads full image bodies; never runs per user.
    dgt_camera_image_probe_enabled: bool = Field(default=False, alias="DGT_CAMERA_IMAGE_PROBE_ENABLED")
    dgt_camera_image_probe_interval_seconds: int = Field(default=1800, alias="DGT_CAMERA_IMAGE_PROBE_INTERVAL_SECONDS")
    dgt_camera_image_probe_timeout_seconds: float = Field(default=8.0, alias="DGT_CAMERA_IMAGE_PROBE_TIMEOUT_SECONDS")
    dgt_camera_image_probe_max_bytes: int = Field(default=4096, alias="DGT_CAMERA_IMAGE_PROBE_MAX_BYTES")
    dgt_camera_image_probe_pause_ms: int = Field(default=300, alias="DGT_CAMERA_IMAGE_PROBE_PAUSE_MS")
    dgt_camera_image_probe_stale_after_seconds: int = Field(default=3600, alias="DGT_CAMERA_IMAGE_PROBE_STALE_AFTER_SECONDS")
    dgt_camera_image_probe_source_ids: str = Field(
        default="161041,163996,161042,163994,168411,161040,169708,169709,1002,1139,168002,167982",
        alias="DGT_CAMERA_IMAGE_PROBE_SOURCE_IDS",
    )

    # D3a pilot: bounded GET + SHA-256 fingerprint (internal only). Disabled by default.
    dgt_camera_image_fingerprint_enabled: bool = Field(default=False, alias="DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED")
    dgt_camera_image_fingerprint_max_bytes: int = Field(default=256 * 1024, alias="DGT_CAMERA_IMAGE_FINGERPRINT_MAX_BYTES")

    dgt_radars_url: str = Field(
        default="https://nap.dgt.es/datex2/dgt/PredefinedLocationsPublication/radares/content.xml",
        alias="DGT_RADARS_URL",
    )
    dgt_radars_timeout_seconds: float = Field(default=20.0, alias="DGT_RADARS_TIMEOUT_SECONDS")
    # Manual-only by default (0 disables the loop). Opt in with an explicit
    # positive interval (e.g. 86400 for the slowly-changing published
    # catalogue); the first cycle then runs immediately at startup.
    dgt_radars_poll_interval_seconds: int = Field(default=0, alias="DGT_RADARS_POLL_INTERVAL_SECONDS")
    # The catalogue changes rarely, so a successful observation stays "live"
    # for 48h by default. This is catalogue freshness: it says nothing about
    # whether any individual device is installed or operational (the feed
    # provides no operational status and no speed limits).
    dgt_radars_stale_after_seconds: int = Field(default=172800, alias="DGT_RADARS_STALE_AFTER_SECONDS")
    dgt_radars_max_bytes: int = Field(default=15 * 1024 * 1024, alias="DGT_RADARS_MAX_BYTES")

    # Madrid municipal traffic intensity (Ayto. Madrid, datos.madrid.es 202087).
    # Disabled by default: no automatic polling, no activation without explicit config.
    madrid_traffic_enabled: bool = Field(default=False, alias="MADRID_TRAFFIC_ENABLED")
    madrid_traffic_url: str = Field(
        default="https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml",
        alias="MADRID_TRAFFIC_URL",
    )
    # The datos.madrid.es portal is slow (observed ReadTimeout at 20s during
    # the first supervised ingestion attempt); 60s remains bounded and
    # configurable per environment. Explicit range 5..120s (Fase 23.1):
    # pydantic rejects out-of-range values at startup so a misconfigured
    # timeout can never silently disable fetch bounding.
    madrid_traffic_timeout_seconds: float = Field(
        default=60.0, ge=5.0, le=120.0, alias="MADRID_TRAFFIC_TIMEOUT_SECONDS"
    )
    madrid_traffic_poll_interval_seconds: int = Field(default=0, alias="MADRID_TRAFFIC_POLL_INTERVAL_SECONDS")
    madrid_traffic_stale_after_seconds: int = Field(default=900, alias="MADRID_TRAFFIC_STALE_AFTER_SECONDS")
    madrid_traffic_max_bytes: int = Field(default=10 * 1024 * 1024, alias="MADRID_TRAFFIC_MAX_BYTES")
    # Source CRS for st_x/st_y. Evidence (see docs/MADRID-TRAFFIC-INTENSITY.md):
    # projected meters in Madrid range consistent with ETRS89 / UTM zone 30N
    # (EPSG:25830), which is Madrid's standard projected CRS. Configurable to
    # allow explicit override if official documentation confirms a different CRS.
    madrid_traffic_source_crs: str = Field(default="EPSG:25830", alias="MADRID_TRAFFIC_SOURCE_CRS")
    # Safety guard: reject catalog updates that are implausibly smaller than a
    # known-good baseline (protects against partial/truncated snapshots).
    madrid_traffic_min_records: int = Field(default=500, alias="MADRID_TRAFFIC_MIN_RECORDS")
    # Relative guard vs previous successful catalog size (0.0 disables).
    madrid_traffic_min_ratio_vs_previous: float = Field(default=0.7, alias="MADRID_TRAFFIC_MIN_RATIO_VS_PREVIOUS")
    # Explicit CRS confirmation gate. Keep false until CRS is confirmed by official evidence.
    madrid_traffic_crs_confirmed: bool = Field(default=False, alias="MADRID_TRAFFIC_CRS_CONFIRMED")

    # Routing/geocoding providers (keyless public instances for low-volume
    # dev use; self-host for anything heavier — see docs/DATA-SOURCES.md).
    # No secrets involved; plain base URLs safe to commit as defaults.
    routing_photon_url: str = Field(default="https://photon.komoot.io", alias="ROUTING_PHOTON_URL")
    routing_photon_timeout_seconds: float = Field(default=10.0, alias="ROUTING_PHOTON_TIMEOUT_SECONDS")
    routing_osrm_url: str = Field(default="https://router.project-osrm.org", alias="ROUTING_OSRM_URL")
    routing_osrm_timeout_seconds: float = Field(default=15.0, alias="ROUTING_OSRM_TIMEOUT_SECONDS")

    # Manual admin ingestion trigger (session-authenticated modern endpoint).
    # Disabled by default; set to true to enable POST /api/v1/admin/ingest/{source_key}.
    admin_ingest_enabled: bool = Field(default=False, alias="ADMIN_INGEST_ENABLED")
    # Legacy field kept for env/config compatibility; no endpoint uses it.
    admin_ingest_key: str = Field(default="", alias="ADMIN_INGEST_KEY")

    # Private admin panel (Phase 1: single administrator, session cookie auth).
    # ADMIN_PASSWORD_HASH is a "pbkdf2-sha256$iterations$salt$hash" record;
    # generate one with:
    #   python3 -c "from nomecontroles_api.core.admin_auth import hash_password; print(hash_password('...'))"
    # All three must be set, otherwise the admin endpoints stay unavailable.
    admin_username: str = Field(default="", alias="ADMIN_USERNAME")
    admin_password_hash: str = Field(default="", alias="ADMIN_PASSWORD_HASH")
    # Absolute session lifetime (12 h). Server-side store: logout revokes now.
    admin_session_max_age_seconds: int = Field(default=43200, alias="ADMIN_SESSION_MAX_AGE_SECONDS")
    # Login brute-force budget per client IP (sliding window, in memory).
    admin_login_max_attempts: int = Field(default=10, alias="ADMIN_LOGIN_MAX_ATTEMPTS")
    admin_login_window_seconds: int = Field(default=300, alias="ADMIN_LOGIN_WINDOW_SECONDS")

    # Reverse-proxy origin secret (Vercel rewrite layer). The proxy injects
    # this value as the ``x-origin-secret`` request header from a private
    # environment variable; browsers can never present a valid value.
    # When set and verified, the backend trusts ``x-real-ip`` as the
    # visitor IP (rate-limit key). When empty (default), the current
    # behaviour is preserved exactly: only ``request.client.host`` is used.
    # The value itself is never logged, rendered or returned (see
    # REDACTED_FIELDS); generate one with e.g. ``openssl rand -hex 32``.
    proxy_origin_secret: str = Field(default="", alias="PROXY_ORIGIN_SECRET")

    @field_validator("cors_origins")
    @classmethod
    def _validate_cors_origins(cls, v: str) -> str:
        origins = [o.strip() for o in v.split(",") if o.strip()]
        if any(o == "*" for o in origins):
            raise ValueError(
                "CORS_ORIGINS must not contain '*' because credentialed admin requests are enabled; "
                "set explicit allowed origins instead."
            )
        return v

    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def admin_auth_is_configured(self) -> bool:
        return bool(self.admin_username.strip()) and bool(self.admin_password_hash.strip())

    def __repr__(self) -> str:
        """Redacted representation: secrets never appear (T7C follow-up).

        ``model_dump()``/attribute access still return real values; only
        the human-readable forms are masked. Empty secrets render as-is
        (nothing to hide); non-empty ones render as ``'***'``.
        """
        parts = []
        for name in self.__class__.model_fields:
            value = getattr(self, name, None)
            if name in self.REDACTED_FIELDS and value:
                parts.append(f"{name}='***'")
            else:
                parts.append(f"{name}={value!r}")
        return f"{self.__class__.__name__}({', '.join(parts)})"

    def __str__(self) -> str:
        return self.__repr__()


settings = Settings()
