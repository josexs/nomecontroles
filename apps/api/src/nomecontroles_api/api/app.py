from __future__ import annotations

import asyncio
import logging
import threading
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Optional

from fastapi import FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders

from nomecontroles_api.adapters.dgt_cameras import DGTCameraAdapter, SOURCE_KEY as CAMERAS_SOURCE_KEY
from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter, SOURCE_KEY as INCIDENTS_SOURCE_KEY
from nomecontroles_api.adapters.dgt_radars import DGTRadarAdapter, SOURCE_KEY as RADARS_SOURCE_KEY
from nomecontroles_api.adapters.madrid_traffic import MadridTrafficAdapter, SOURCE_KEY as MADRID_TRAFFIC_SOURCE_KEY
from nomecontroles_api.api.schemas import (
    AdminCountsData,
    AdminLoginIn,
    AdminMongoData,
    AdminOverviewData,
    AdminSessionData,
    AdminSourceData,
    CameraOut,
    Envelope,
    ErrorBody,
    ErrorEnvelope,
    HealthData,
    IncidentOut,
    IngestionRunOut,
    Meta,
    GeocodeEnvelope,
    GeocodeMeta,
    PlaceOut,
    RouteOut,
    SpeedControlOut,
    StatusData,
    TrafficPointOut,
    camera_to_out,
    incident_to_out,
    ingestion_run_to_out,
    place_to_out,
    route_to_out,
    speed_control_to_out,
    traffic_point_to_out,
)
from nomecontroles_api.core.admin_auth import (
    PROXY_ORIGIN_SECRET_HEADER,
    PROXY_REAL_IP_HEADER,
    SESSION_COOKIE_NAME,
    AdminSessionStore,
    LoginRateLimiter,
    parse_proxy_client_ip,
    proxy_secret_matches,
    verify_password,
)
from nomecontroles_api.core.config import Settings, settings as default_settings
from nomecontroles_api.core.logging import setup_logging
from nomecontroles_api.domain.models import compute_freshness, compute_lifecycle
from nomecontroles_api.repositories.base import (
    CameraRepository,
    IncidentRepository,
    IngestionRunRepository,
    SourceStatusRepository,
    SpeedControlRepository,
    TrafficPointRepository,
)
from nomecontroles_api.repositories.memory import (
    InMemoryCameraImageCheckRepository,
    InMemoryCameraRepository,
    InMemoryIncidentRepository,
    InMemoryIngestionRunRepository,
    InMemorySourceStatusRepository,
    InMemorySpeedControlRepository,
    InMemoryTrafficPointRepository,
)
from nomecontroles_api.services.camera_ingestion import CameraIngestionService
from nomecontroles_api.services.camera_image_probe import CameraImageProbeService
from nomecontroles_api.services.ingestion import AlreadyRunningError, IngestionService, _safe_error
from nomecontroles_api.services.madrid_traffic_ingestion import MadridTrafficIngestionService
from nomecontroles_api.services.radar_ingestion import RadarIngestionService
from nomecontroles_api.services.purge import IncidentPurgeService

logger = logging.getLogger(__name__)


#: URL prefix identifying administrative responses. Everything under it
#: carries session data or operational state and must never be stored by
#: shared caches (private + no-store, no per-endpoint duplication).
ADMIN_API_PREFIX = "/api/v1/admin"

#: Exact Cache-Control value attached to every admin API response.
ADMIN_NO_STORE_VALUE = "private, no-store"


class _AdminNoStoreMiddleware:
    """Attach ``Cache-Control: private, no-store`` to admin responses.

    Runs at ASGI level so success, ``HTTPException`` (401/403/404/409/422/
    429/503) and unhandled-exception responses are all covered uniformly.
    Existing ``Cache-Control`` values are never overwritten (defence in
    depth: a stricter value set elsewhere always wins).
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or not str(scope.get("path", "")).startswith(ADMIN_API_PREFIX):
            await self.app(scope, receive, send)
            return

        async def send_no_store(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(raw=message.setdefault("headers", []))
                if "cache-control" not in headers:
                    headers["Cache-Control"] = ADMIN_NO_STORE_VALUE
            await send(message)

        await self.app(scope, receive, send_no_store)


def _close_quietly(client) -> None:
    """Close the single shared MongoDB client without masking the original error.

    A failing ``close()`` is logged and swallowed on purpose: it must never
    replace the exception that triggered the shutdown path. Accepts ``None``
    (memory backend, nothing to close).
    """
    if client is None:
        return
    try:
        client.close()
    except Exception:
        logger.warning("mongo.close_failed")


def _mongo_host_for_log(uri: str) -> str:
    """Return only the hostname for diagnostics (never credentials or full URI)."""
    try:
        from urllib.parse import urlparse

        return urlparse(uri).hostname or "configured host"
    except Exception:  # pragma: no cover - defensive
        return "configured host"


class Services:
    """Repositories, ingestion services and (optionally) the shared Mongo client.

    The client is created once per process and closed on shutdown (see the
    lifespan handler). It is ``None`` when the in-memory backend is selected.
    """

    def __init__(
        self,
        *,
        incident_repo: IncidentRepository,
        camera_repo: CameraRepository,
        source_status_repo: SourceStatusRepository,
        ingestion: IngestionService,
        camera_ingestion: CameraIngestionService,
        run_repo: IngestionRunRepository | None = None,
        speed_control_repo: SpeedControlRepository | None = None,
        radar_ingestion: RadarIngestionService | None = None,
        traffic_point_repo: TrafficPointRepository | None = None,
        madrid_traffic_ingestion: MadridTrafficIngestionService | None = None,
        camera_image_probe: CameraImageProbeService | None = None,
        camera_image_check_repo=None,
        purge: IncidentPurgeService | None = None,
        mongo_client=None,
    ) -> None:
        self.incident_repo = incident_repo
        self.camera_repo = camera_repo
        self.speed_control_repo = speed_control_repo
        self.traffic_point_repo = traffic_point_repo
        self.source_status_repo = source_status_repo
        self.run_repo = run_repo
        self.ingestion = ingestion
        self.camera_ingestion = camera_ingestion
        self.radar_ingestion = radar_ingestion
        self.madrid_traffic_ingestion = madrid_traffic_ingestion
        self.camera_image_probe = camera_image_probe
        self.camera_image_check_repo = camera_image_check_repo
        self.purge = purge
        self.mongo_client = mongo_client

logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(timezone.utc)


_SAFE_ENDPOINT_CHARS = set("/-_.~{}")


def _safe_endpoint_identifier(request: Request) -> str:
    """Return a log-safe endpoint identifier (no query, credentials or user data).

    Uses only framework-controlled values: the matched route template
    (e.g. ``/api/v1/incidents/{id}``) or, failing that, the matched endpoint
    function name. If neither exists, returns the fixed identifier
    ``unmatched_endpoint``. The real request path is never logged as a fallback
    because it may contain user-controlled identifiers or tokens. The result is
    normalised to a conservative ASCII charset and bounded in length so it can
    never carry URLs, tokens or arbitrary exception content into the logs.
    """
    route = request.scope.get("route")
    route_path = getattr(route, "path", None)
    if isinstance(route_path, str) and route_path:
        return _normalise_endpoint_token(route_path)

    endpoint = request.scope.get("endpoint")
    if endpoint is not None:
        name = getattr(endpoint, "__name__", None) or getattr(endpoint, "__qualname__", None)
        if isinstance(name, str) and name:
            return _normalise_endpoint_token(name)

    return "unmatched_endpoint"


def _normalise_endpoint_token(value: object) -> str:
    text = str(value)
    if "@" in text:
        # Defensive: never log userinfo even if it somehow reaches the value.
        text = text.rsplit("@", 1)[-1]
    normalised = "".join(
        ch if ch.isascii() and (ch.isalnum() or ch in _SAFE_ENDPOINT_CHARS) else "?"
        for ch in text
    )
    return normalised[:200] or "unmatched_endpoint"


class CameraImageProbeRuntime:
    """Minimal runtime for the D2 one-shot probe (no FastAPI, no ingestion/purge)."""

    def __init__(self, *, camera_image_probe: CameraImageProbeService, mongo_client=None) -> None:
        self.camera_image_probe = camera_image_probe
        self.mongo_client = mongo_client


def _require_mongodb_uri_in_production(app_settings: Settings) -> None:
    if app_settings.app_env == "production" and not app_settings.mongodb_uri:
        raise RuntimeError(
            "MONGODB_URI is required when APP_ENV=production: refusing to run "
            "with the in-memory repository in production."
        )


def _open_mongo_db(app_settings: Settings):
    from nomecontroles_api.repositories.mongo import create_mongo_client

    client = create_mongo_client(app_settings.mongodb_uri)
    try:
        client.admin.command("ping")
    except Exception as exc:
        # Connection itself failed: close the just-created client and fail
        # with a sanitized error (host only, never URI or credentials).
        _close_quietly(client)
        host = _mongo_host_for_log(app_settings.mongodb_uri)
        raise RuntimeError(
            f"Cannot reach MongoDB at {host}: check MONGODB_URI, network "
            "access and credentials. Refusing to fall back to memory."
        ) from exc
    try:
        db = client[app_settings.mongodb_db]
        return client, db
    except Exception:
        _close_quietly(client)
        raise


def _camera_image_probe_source_ids(app_settings: Settings) -> list[str]:
    return [s.strip() for s in app_settings.dgt_camera_image_probe_source_ids.split(",") if s.strip()]


def build_camera_image_probe_services(app_settings: Settings) -> CameraImageProbeRuntime:
    """Build the minimal runtime needed for the D2 camera image probe CLI.

    Unlike ``build_services()``, this does NOT initialize incident/radar/camera
    ingestion repos/services, purge, or unrelated indexes. It only wires the
    camera catalog reader, probe result repository and distributed lease lock.
    """
    _require_mongodb_uri_in_production(app_settings)
    if app_settings.mongodb_uri:
        from nomecontroles_api.repositories.mongo import (
            MongoCameraImageCheckRepository,
            MongoCameraRepository,
            MongoProbeExecutionLock,
        )

        client, db = _open_mongo_db(app_settings)
        try:
            camera_repo = MongoCameraRepository(db)
            camera_image_check_repo = MongoCameraImageCheckRepository(db)
            camera_image_check_repo.ensure_indexes()
            probe_execution_lock = MongoProbeExecutionLock(db)
            probe_execution_lock.ensure_indexes()
            logger.info("storage.backend=mongodb db=%s scope=camera_image_probe", app_settings.mongodb_db)
            mongo_client = client
        except Exception:
            _close_quietly(client)
            raise
    else:
        camera_repo = InMemoryCameraRepository()
        camera_image_check_repo = InMemoryCameraImageCheckRepository()
        probe_execution_lock = None
        logger.info("storage.backend=memory scope=camera_image_probe")
        mongo_client = None

    try:
        camera_image_probe = CameraImageProbeService(
            camera_repo=camera_repo,
            check_repo=camera_image_check_repo,
            timeout_seconds=app_settings.dgt_camera_image_probe_timeout_seconds,
            max_bytes=app_settings.dgt_camera_image_probe_max_bytes,
            pause_ms=app_settings.dgt_camera_image_probe_pause_ms,
            stale_after_seconds=app_settings.dgt_camera_image_probe_stale_after_seconds,
            source_ids=_camera_image_probe_source_ids(app_settings),
            execution_lock=probe_execution_lock,
            fingerprint_enabled=app_settings.dgt_camera_image_fingerprint_enabled,
            fingerprint_max_bytes=app_settings.dgt_camera_image_fingerprint_max_bytes,
        )
        return CameraImageProbeRuntime(camera_image_probe=camera_image_probe, mongo_client=mongo_client)
    except Exception:
        _close_quietly(mongo_client)
        raise


def build_services(app_settings: Settings) -> Services:
    # Repositories: Mongo if configured, otherwise in-memory for local dev/tests.
    # There is intentionally NO silent fallback: if MongoDB is configured but
    # unreachable, startup fails explicitly instead of serving an empty
    # in-memory store. Production additionally requires MONGODB_URI so a
    # deploy can never look healthy while persisting nothing.
    _require_mongodb_uri_in_production(app_settings)
    if app_settings.mongodb_uri:
        from nomecontroles_api.repositories.mongo import (
            MongoCameraImageCheckRepository,
            MongoCameraRepository,
            MongoIncidentRepository,
            MongoIngestionRunRepository,
            MongoProbeExecutionLock,
            MongoSourceStatusRepository,
            MongoSpeedControlRepository,
            MongoTrafficPointRepository,
        )

        client, db = _open_mongo_db(app_settings)
        try:
            incident_repo = MongoIncidentRepository(db)
            camera_repo = MongoCameraRepository(db)
            speed_control_repo = MongoSpeedControlRepository(db)
            traffic_point_repo = MongoTrafficPointRepository(db)
            source_status_repo = MongoSourceStatusRepository(db)
            run_repo = MongoIngestionRunRepository(db)
            incident_repo.ensure_indexes()
            camera_repo.ensure_indexes()
            speed_control_repo.ensure_indexes()
            traffic_point_repo.ensure_indexes()
            source_status_repo.ensure_indexes()
            run_repo.ensure_indexes()
            logger.info("storage.backend=mongodb db=%s", app_settings.mongodb_db)
            mongo_client = client
        except Exception:
            # The connection worked but wiring failed afterwards: still close
            # the single shared client exactly once, then propagate the
            # original error unmodified (never masked as unreachable).
            _close_quietly(client)
            raise
    else:
        incident_repo = InMemoryIncidentRepository()
        camera_repo = InMemoryCameraRepository()
        speed_control_repo = InMemorySpeedControlRepository()
        traffic_point_repo = InMemoryTrafficPointRepository()
        source_status_repo = InMemorySourceStatusRepository()
        run_repo = InMemoryIngestionRunRepository()
        logger.info("storage.backend=memory")
        mongo_client = None

    # Everything below runs with a live connection (or no client at all).
    # Any failure here must still close the single shared client exactly
    # once before propagating the original error.
    try:
        # Single shared lock: incident ingestion and incident purge must never
        # overlap (TOCTOU-safe: the check and acquisition are the same operation).
        incidents_coordination_lock = threading.Lock()
        adapter = DGTDatex2IncidentAdapter(
            url=app_settings.dgt_incidents_url,
            timeout_seconds=app_settings.dgt_incidents_timeout_seconds,
            max_bytes=app_settings.dgt_incidents_max_bytes,
        )
        ingestion = IngestionService(
            incident_repo=incident_repo,
            source_status_repo=source_status_repo,
            adapter=adapter,
            stale_after_seconds=app_settings.dgt_incidents_stale_after_seconds,
            run_repo=run_repo,
            coordination_lock=incidents_coordination_lock,
        )
        camera_adapter = DGTCameraAdapter(
            url=app_settings.dgt_cameras_url,
            timeout_seconds=app_settings.dgt_cameras_timeout_seconds,
            max_bytes=app_settings.dgt_cameras_max_bytes,
        )
        camera_ingestion = CameraIngestionService(
            camera_repo=camera_repo,
            source_status_repo=source_status_repo,
            adapter=camera_adapter,
            stale_after_seconds=app_settings.dgt_cameras_stale_after_seconds,
            run_repo=run_repo,
        )
        if mongo_client is not None:
            camera_image_check_repo = MongoCameraImageCheckRepository(db)
            camera_image_check_repo.ensure_indexes()
            probe_execution_lock = MongoProbeExecutionLock(db)
            probe_execution_lock.ensure_indexes()
        else:
            camera_image_check_repo = InMemoryCameraImageCheckRepository()
            probe_execution_lock = None
        camera_image_probe = CameraImageProbeService(
            camera_repo=camera_repo,
            check_repo=camera_image_check_repo,
            timeout_seconds=app_settings.dgt_camera_image_probe_timeout_seconds,
            max_bytes=app_settings.dgt_camera_image_probe_max_bytes,
            pause_ms=app_settings.dgt_camera_image_probe_pause_ms,
            stale_after_seconds=app_settings.dgt_camera_image_probe_stale_after_seconds,
            source_ids=_camera_image_probe_source_ids(app_settings),
            execution_lock=probe_execution_lock,
            fingerprint_enabled=app_settings.dgt_camera_image_fingerprint_enabled,
            fingerprint_max_bytes=app_settings.dgt_camera_image_fingerprint_max_bytes,
        )
        radar_adapter = DGTRadarAdapter(
            url=app_settings.dgt_radars_url,
            timeout_seconds=app_settings.dgt_radars_timeout_seconds,
            max_bytes=app_settings.dgt_radars_max_bytes,
        )
        radar_ingestion = RadarIngestionService(
            speed_control_repo=speed_control_repo,
            source_status_repo=source_status_repo,
            adapter=radar_adapter,
            stale_after_seconds=app_settings.dgt_radars_stale_after_seconds,
            run_repo=run_repo,
        )
        madrid_traffic_adapter = MadridTrafficAdapter(
            url=app_settings.madrid_traffic_url,
            timeout_seconds=app_settings.madrid_traffic_timeout_seconds,
            max_bytes=app_settings.madrid_traffic_max_bytes,
            source_crs=app_settings.madrid_traffic_source_crs,
            min_records=app_settings.madrid_traffic_min_records,
        )
        madrid_traffic_ingestion = MadridTrafficIngestionService(
            traffic_repo=traffic_point_repo,
            source_status_repo=source_status_repo,
            adapter=madrid_traffic_adapter,
            stale_after_seconds=app_settings.madrid_traffic_stale_after_seconds,
            run_repo=run_repo,
            min_ratio_vs_previous=app_settings.madrid_traffic_min_ratio_vs_previous,
            crs_confirmed=app_settings.madrid_traffic_crs_confirmed,
        )
        purge = IncidentPurgeService(
            incident_repo=incident_repo,
            source_status_repo=source_status_repo,
            fresh_after_seconds=app_settings.dgt_incidents_stale_after_seconds,
            unseen_retention_hours=app_settings.incident_unseen_retention_hours,
            resolved_retention_hours=app_settings.incident_resolved_retention_hours,
            batch_size=app_settings.incident_purge_batch_size,
            dry_run=app_settings.incident_purge_dry_run,
            coordination_lock=incidents_coordination_lock,
        )
        return Services(
            incident_repo=incident_repo,
            camera_repo=camera_repo,
            speed_control_repo=speed_control_repo,
            traffic_point_repo=traffic_point_repo,
            source_status_repo=source_status_repo,
            run_repo=run_repo,
            ingestion=ingestion,
            camera_ingestion=camera_ingestion,
            radar_ingestion=radar_ingestion,
            madrid_traffic_ingestion=madrid_traffic_ingestion,
            camera_image_probe=camera_image_probe,
            camera_image_check_repo=camera_image_check_repo,
            purge=purge,
            mongo_client=mongo_client,
        )
    except Exception:
        _close_quietly(mongo_client)
        raise


def _services(request: Request) -> Services:
    """Services initialized once per process during lifespan startup."""
    services = request.app.state.services
    if services is None:
        raise HTTPException(status_code=503, detail="Service not initialized")
    return services


def create_app(app_settings: Optional[Settings] = None) -> FastAPI:
    """Build the FastAPI application without opening any connections.

    Importing this module and calling :func:`create_app` performs zero I/O:
    the MongoDB client, repository wiring and ingestion services are created
    once inside the lifespan startup handler. Route handlers resolve them
    from ``request.app.state`` so every request uses the same instances.
    """
    app_settings = app_settings or default_settings
    setup_logging(app_settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        stop_event = asyncio.Event()
        tasks: list[asyncio.Task] = []
        # Single service/repository wiring per process. Fail-fast stays here:
        # unreachable MongoDB (or production without URI) aborts startup.
        services = build_services(app_settings)
        app.state.services = services
        app.state.settings = app_settings
        try:
            # Periodic ingestion loops (simple in-process schedulers). Disabled by interval <= 0.
            if app_settings.dgt_incidents_poll_interval_seconds > 0:
                tasks.append(
                    asyncio.create_task(
                        services.ingestion.run_periodic(
                            app_settings.dgt_incidents_poll_interval_seconds, stop_event=stop_event
                        )
                    )
                )
            else:
                logger.info("ingestion.loop.disabled source=%s", INCIDENTS_SOURCE_KEY)
            if app_settings.dgt_cameras_poll_interval_seconds > 0:
                tasks.append(
                    asyncio.create_task(
                        services.camera_ingestion.run_periodic(
                            app_settings.dgt_cameras_poll_interval_seconds, stop_event=stop_event
                        )
                    )
                )
            else:
                logger.info("ingestion.loop.disabled source=%s", CAMERAS_SOURCE_KEY)
            if app_settings.dgt_radars_poll_interval_seconds > 0:
                tasks.append(
                    asyncio.create_task(
                        services.radar_ingestion.run_periodic(
                            app_settings.dgt_radars_poll_interval_seconds, stop_event=stop_event
                        )
                    )
                )
            else:
                logger.info("ingestion.loop.disabled source=%s", RADARS_SOURCE_KEY)
            if app_settings.madrid_traffic_enabled and app_settings.madrid_traffic_poll_interval_seconds > 0:
                tasks.append(
                    asyncio.create_task(
                        services.madrid_traffic_ingestion.run_periodic(
                            app_settings.madrid_traffic_poll_interval_seconds, stop_event=stop_event
                        )
                    )
                )
            else:
                logger.info("ingestion.loop.disabled source=%s", MADRID_TRAFFIC_SOURCE_KEY)
            if app_settings.dgt_camera_image_probe_enabled and services.camera_image_probe is not None:
                tasks.append(
                    asyncio.create_task(
                        services.camera_image_probe.run_periodic(
                            app_settings.dgt_camera_image_probe_interval_seconds, stop_event=stop_event
                        )
                    )
                )
            else:
                logger.info("camera_image_probe.loop.disabled")
            # Retention purge (independent of ingestion). Disabled by default.
            if app_settings.incident_purge_enabled and services.purge is not None:
                tasks.append(
                    asyncio.create_task(
                        services.purge.run_periodic(
                            app_settings.incident_purge_interval_seconds, stop_event=stop_event
                        )
                    )
                )
            else:
                logger.info("incidents.purge.loop.disabled")
            try:
                yield
            finally:
                # Cooperative shutdown: wake the loops and wait for them to
                # finish on their own. An in-flight ingestion runs inside a
                # worker thread (asyncio.to_thread): cancelling the asyncio
                # task would NOT stop that thread, so gather() could return
                # while the thread still uses the repositories and the MongoDB
                # client below would close too early. Waiting for natural
                # termination guarantees no ingestion thread outlives the
                # client. Network timeouts plus the retry cap keep every
                # cycle bounded, so this wait cannot hang forever.
                stop_event.set()
                # Waiting gathers every loop without cancelling any of them.
                # asyncio.gather(..., return_exceptions=True) ensures one
                # misbehaving task never prevents waiting for the others.
                if tasks:
                    results = await asyncio.gather(*tasks, return_exceptions=True)
                    for result in results:
                        if isinstance(result, asyncio.CancelledError):
                            # Only if something external cancelled a loop; our
                            # own shutdown never cancels anymore.
                            continue
                        if isinstance(result, BaseException):
                            # Real task failure: visible, sanitized (type only,
                            # never messages that could carry URLs/credentials).
                            logger.warning(
                                "ingestion.loop.error error_type=%s",
                                type(result).__name__,
                            )
        finally:
            # Always close the shared MongoDB client on shutdown, including
            # when startup fails after the client was created. No-op for memory.
            _close_quietly(services.mongo_client)

    app = FastAPI(
        title="Nomecontroles API",
        version="0.1.0",
        description="Backend de Nomecontroles (Fase 3: incidencias DGT DATEX2).",
        lifespan=lifespan,
    )

    # Services are created in lifespan startup (see above); before that the
    # app only carries configuration. Tests must enter the lifespan
    # (``with TestClient(app):``) before using endpoints or app.state.services.
    app.state.settings = app_settings
    app.state.services = None

    app.add_middleware(
        CORSMiddleware,
        # Explicit origins only (never "*"): the private admin frontend needs
        # credentialed browser calls (session cookie), so allow_credentials is
        # on. Add the admin origin to CORS_ORIGINS when serving it.
        allow_origins=app_settings.cors_origins_list(),
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    # Private admin auth state (no I/O): in-process session registry + login
    # rate limiter, both keyed from the fixed app settings.
    app.state.admin_sessions = AdminSessionStore()
    app.state.admin_limiter = LoginRateLimiter(
        max_attempts=app_settings.admin_login_max_attempts,
        window_seconds=app_settings.admin_login_window_seconds,
    )

    # Centralized anti-cache for every admin response (success, HTTP error
    # and unhandled-error paths alike): session data must never be stored
    # by shared caches or the CDN rewrite layer. Public endpoints are
    # intentionally untouched and stay cacheable.
    app.add_middleware(_AdminNoStoreMiddleware)

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        code = "http_error"
        if exc.status_code == 404:
            code = "not_found"
        elif exc.status_code == 400:
            code = "invalid_parameter"
        elif exc.status_code == 422:
            code = "validation_error"
        return JSONResponse(
            status_code=exc.status_code,
            content=ErrorEnvelope(error=ErrorBody(code=code, message=str(exc.detail), details={})).model_dump(),
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        # Safe diagnostics only. Never log str(exc)/repr(exc), the traceback or
        # exc_info: unhandled exceptions may embed URLs with credentials, query
        # tokens or other sensitive request/feed data. The HTTP response stays a
        # generic 500 with no internal details.
        logger.error(
            "unhandled_error endpoint=%s error_type=%s code=%s",
            _safe_endpoint_identifier(request),
            type(exc).__name__,
            "internal_error",
        )
        return JSONResponse(
            status_code=500,
            content=ErrorEnvelope(
                error=ErrorBody(code="internal_error", message="Internal server error", details={})
            ).model_dump(),
        )

    @app.get("/health", response_model=Envelope[HealthData], tags=["system"])
    def health() -> Envelope[HealthData]:
        return Envelope(
            data=HealthData(status="ok", service="nomecontroles-api", time=_now()),
            meta=Meta(generatedAt=_now()),
        )

    @app.get("/api/v1/status", response_model=Envelope[StatusData], tags=["system"])
    def get_status(request: Request) -> Envelope[StatusData]:
        services = _services(request)
        sources = services.source_status_repo.list()
        # Refresh computed freshness on read
        now = _now()
        for s in sources:
            s.freshness = compute_freshness(
                last_success_at=s.lastSuccessAt,
                stale_after_seconds=s.staleAfterSeconds,
                now=now,
            )
        return Envelope(
            data=StatusData(status="ok", version=app.version, time=now, sources=sources),
            meta=Meta(generatedAt=now),
        )

    @app.get("/api/v1/incidents", response_model=Envelope[list[IncidentOut]], tags=["incidents"])
    def list_incidents(
        request: Request,
        road: Optional[str] = Query(default=None, description="Filter by road (exact, case-insensitive)"),
        province: Optional[str] = Query(default=None, description="Filter by province (exact, case-insensitive)"),
        category: Optional[str] = Query(default=None),
        severity: Optional[str] = Query(default=None),
        status: Optional[str] = Query(default=None),
        q: Optional[str] = Query(default=None, max_length=100, description="Text search over road, title, location and province (case-insensitive substring)"),
        lifecycle: Optional[str] = Query(default="current", description="Operational lifecycle filter: current (default) | unseen | resolved | all"),
        observed_after: Optional[datetime] = Query(default=None, description="Only incidents observed at or after this time (ISO 8601)"),
        observed_before: Optional[datetime] = Query(default=None, description="Only incidents observed at or before this time (ISO 8601)"),
        resolved: Optional[bool] = Query(default=None, description="Only resolved (true) or only unresolved (false) incidents"),
        sort: str = Query(default="observed", description="Sort order: observed (observedAt DESC, default) | updated (legacy updatedAt DESC)"),
        limit: int = Query(default=20, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> Envelope[list[IncidentOut]]:
        if lifecycle is not None and lifecycle not in {"current", "unseen", "resolved", "all"}:
            raise HTTPException(status_code=422, detail="Invalid lifecycle (expected current | unseen | resolved | all)")
        if sort not in {"observed", "updated"}:
            raise HTTPException(status_code=422, detail="Invalid sort (expected observed | updated)")
        services = _services(request)
        now = _now()
        stale_after = app_settings.dgt_incidents_stale_after_seconds
        src = services.source_status_repo.get("dgt_incidents_v37")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        lifecycle_filter = None if lifecycle == "all" else lifecycle
        items, total = services.incident_repo.list_incidents(
            road=road,
            province=province,
            category=category,
            severity=severity,
            status=status,
            q=q,
            limit=limit,
            offset=offset,
            lifecycle=lifecycle_filter,
            lifecycle_now=now,
            fresh_after_seconds=stale_after,
            observed_after=observed_after,
            observed_before=observed_before,
            resolved=resolved,
            sort=sort,
        )
        # One shared timestamp per request: freshness and lifecycle always agree.
        data = []
        for item in items:
            item.freshness = compute_freshness(
                last_success_at=item.observedAt,
                stale_after_seconds=stale_after,
                now=now,
            )
            data.append(
                incident_to_out(
                    item,
                    lifecycle=compute_lifecycle(
                        status=item.status,
                        observed_at=item.observedAt,
                        resolved_at=item.resolvedAt,
                        now=now,
                        fresh_after_seconds=stale_after,
                    ),
                )
            )
        return Envelope(
            data=data,
            meta=Meta(generatedAt=now, total=total, limit=limit, offset=offset),
        )

    @app.get("/api/v1/incidents/{incident_id}", response_model=Envelope[IncidentOut], tags=["incidents"])
    def get_incident(incident_id: str, request: Request) -> Envelope[IncidentOut]:
        services = _services(request)
        item = services.incident_repo.get_incident(incident_id)
        if not item:
            raise HTTPException(status_code=404, detail="Incident not found")
        now = _now()
        stale_after = app_settings.dgt_incidents_stale_after_seconds
        src = services.source_status_repo.get("dgt_incidents_v37")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        item.freshness = compute_freshness(last_success_at=item.observedAt, stale_after_seconds=stale_after, now=now)
        return Envelope(
            data=incident_to_out(
                item,
                lifecycle=compute_lifecycle(
                    status=item.status,
                    observed_at=item.observedAt,
                    resolved_at=item.resolvedAt,
                    now=now,
                    fresh_after_seconds=stale_after,
                ),
            ),
            meta=Meta(generatedAt=now),
        )

    @app.get("/api/v1/cameras", response_model=Envelope[list[CameraOut]], tags=["cameras"])
    def list_cameras(
        request: Request,
        road: Optional[str] = Query(default=None, description="Filter by road (exact, case-insensitive)"),
        province: Optional[str] = Query(default=None, description="Filter by province (exact, case-insensitive)"),
        q: Optional[str] = Query(default=None, max_length=100, description="Text search over sourceId, id, name, road, roadDestination, province and kilometer point (case-insensitive substring)"),
        limit: int = Query(default=20, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> Envelope[list[CameraOut]]:
        services = _services(request)
        items, total = services.camera_repo.list_cameras(
            road=road,
            province=province,
            q=q,
            limit=limit,
            offset=offset,
        )
        now = _now()
        # Recompute freshness on read from observedAt (same semantics as incidents).
        stale_after = app_settings.dgt_cameras_stale_after_seconds
        src = services.source_status_repo.get("dgt_cameras_v37")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        for item in items:
            item.freshness = compute_freshness(
                last_success_at=item.observedAt,
                stale_after_seconds=stale_after,
                now=now,
            )
        checks = services.camera_image_check_repo.list_by_camera_ids([i.id for i in items]) if services.camera_image_check_repo else {}
        return Envelope(
            data=[
                camera_to_out(
                    i,
                    image_check=checks.get(i.id),
                    image_check_stale_after_seconds=app_settings.dgt_camera_image_probe_stale_after_seconds,
                    now=now,
                )
                for i in items
            ],
            meta=Meta(generatedAt=now, total=total, limit=limit, offset=offset),
        )

    @app.get("/api/v1/cameras/{camera_id}", response_model=Envelope[CameraOut], tags=["cameras"])
    def get_camera(camera_id: str, request: Request) -> Envelope[CameraOut]:
        services = _services(request)
        item = services.camera_repo.get_camera(camera_id)
        if not item:
            raise HTTPException(status_code=404, detail="Camera not found")
        now = _now()
        stale_after = app_settings.dgt_cameras_stale_after_seconds
        src = services.source_status_repo.get("dgt_cameras_v37")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        item.freshness = compute_freshness(last_success_at=item.observedAt, stale_after_seconds=stale_after, now=now)
        check = services.camera_image_check_repo.get_by_camera_id(item.id) if services.camera_image_check_repo else None
        return Envelope(
            data=camera_to_out(
                item,
                image_check=check,
                image_check_stale_after_seconds=app_settings.dgt_camera_image_probe_stale_after_seconds,
                now=now,
            ),
            meta=Meta(generatedAt=now),
        )

    def _parse_bbox(value: Optional[str]) -> Optional[tuple[float, float, float, float]]:
        if value is None or not value.strip():
            return None
        parts = [p.strip() for p in value.split(",")]
        if len(parts) != 4:
            raise HTTPException(status_code=422, detail="Invalid bbox (expected minLon,minLat,maxLon,maxLat)")
        try:
            min_lon, min_lat, max_lon, max_lat = (float(p) for p in parts)
        except ValueError:
            raise HTTPException(status_code=422, detail="Invalid bbox (expected numeric minLon,minLat,maxLon,maxLat)")
        if not (-180 <= min_lon <= 180 and -180 <= max_lon <= 180 and -90 <= min_lat <= 90 and -90 <= max_lat <= 90):
            raise HTTPException(status_code=422, detail="Invalid bbox (out of range)")
        if min_lon > max_lon or min_lat > max_lat:
            raise HTTPException(status_code=422, detail="Invalid bbox (min must be <= max)")
        return (min_lon, min_lat, max_lon, max_lat)

    @app.get("/api/v1/traffic/points", response_model=Envelope[list[TrafficPointOut]], tags=["traffic"])
    def list_traffic_points(
        request: Request,
        q: Optional[str] = Query(default=None, max_length=100, description="Text search over name/roadLabel/sourceId"),
        reliability: Optional[str] = Query(default=None, description="Filter by reliability: reliable | unreliable | unknown"),
        service_level: Optional[int] = Query(default=None, ge=0, le=10, description="Filter by exact service level"),
        level_min: Optional[int] = Query(default=None, ge=0, le=10, description="Minimum service level"),
        level_max: Optional[int] = Query(default=None, ge=0, le=10, description="Maximum service level"),
        has_error: Optional[bool] = Query(default=None, description="Filter by source error flag"),
        bbox: Optional[str] = Query(default=None, description="Geographic filter as minLon,minLat,maxLon,maxLat"),
        limit: int = Query(default=100, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
    ) -> Envelope[list[TrafficPointOut]]:
        services = _services(request)
        if services.traffic_point_repo is None:
            raise HTTPException(status_code=503, detail="Traffic repository not initialized")
        if reliability is not None and reliability not in {"reliable", "unreliable", "unknown"}:
            raise HTTPException(status_code=422, detail="Invalid reliability (expected reliable | unreliable | unknown)")
        if service_level is not None:
            level_min = service_level
            level_max = service_level
        bbox_parsed = _parse_bbox(bbox)
        items, total = services.traffic_point_repo.list_traffic_points(
            q=q,
            reliability=reliability,
            level_min=level_min,
            level_max=level_max,
            has_error=has_error,
            bbox=bbox_parsed,
            limit=limit,
            offset=offset,
        )
        now = _now()
        stale_after = app_settings.madrid_traffic_stale_after_seconds
        src = services.source_status_repo.get("madrid_traffic_intensity")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        for item in items:
            item.freshness = compute_freshness(last_success_at=item.observedAt, stale_after_seconds=stale_after, now=now)
        return Envelope(
            data=[traffic_point_to_out(i) for i in items],
            meta=Meta(generatedAt=now, total=total, limit=limit, offset=offset),
        )

    @app.get("/api/v1/traffic/points/{point_id}", response_model=Envelope[TrafficPointOut], tags=["traffic"])
    def get_traffic_point(point_id: str, request: Request) -> Envelope[TrafficPointOut]:
        services = _services(request)
        if services.traffic_point_repo is None:
            raise HTTPException(status_code=503, detail="Traffic repository not initialized")
        item = services.traffic_point_repo.get_traffic_point(point_id)
        if not item:
            raise HTTPException(status_code=404, detail="Traffic point not found")
        now = _now()
        stale_after = app_settings.madrid_traffic_stale_after_seconds
        src = services.source_status_repo.get("madrid_traffic_intensity")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        item.freshness = compute_freshness(last_success_at=item.observedAt, stale_after_seconds=stale_after, now=now)
        return Envelope(data=traffic_point_to_out(item), meta=Meta(generatedAt=now))

    @app.get("/api/v1/speed-controls", response_model=Envelope[list[SpeedControlOut]], tags=["speed-controls"])
    def list_speed_controls(
        request: Request,
        road: Optional[str] = Query(default=None, description="Filter by road (exact, case-insensitive)"),
        province: Optional[str] = Query(default=None, description="Filter by province (exact, case-insensitive)"),
        kind: Optional[str] = Query(default=None, description="Filter by kind: fixed | section"),
        q: Optional[str] = Query(default=None, max_length=100, description="Text search over name, road and province (case-insensitive substring)"),
        limit: int = Query(default=20, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> Envelope[list[SpeedControlOut]]:
        if kind is not None and kind not in {"fixed", "section"}:
            raise HTTPException(status_code=422, detail="Invalid kind (expected fixed | section)")
        services = _services(request)
        items, total = services.speed_control_repo.list_speed_controls(
            road=road,
            province=province,
            kind=kind,
            q=q,
            limit=limit,
            offset=offset,
        )
        now = _now()
        # Recompute freshness on read from observedAt (same semantics as incidents/cameras).
        stale_after = app_settings.dgt_radars_stale_after_seconds
        src = services.source_status_repo.get("dgt_radars_v1")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        for item in items:
            item.freshness = compute_freshness(
                last_success_at=item.observedAt,
                stale_after_seconds=stale_after,
                now=now,
            )
        return Envelope(
            data=[speed_control_to_out(i) for i in items],
            meta=Meta(generatedAt=now, total=total, limit=limit, offset=offset),
        )

    @app.get("/api/v1/speed-controls/{control_id}", response_model=Envelope[SpeedControlOut], tags=["speed-controls"])
    def get_speed_control(control_id: str, request: Request) -> Envelope[SpeedControlOut]:
        services = _services(request)
        item = services.speed_control_repo.get_speed_control(control_id)
        if not item:
            raise HTTPException(status_code=404, detail="Speed control not found")
        now = _now()
        stale_after = app_settings.dgt_radars_stale_after_seconds
        src = services.source_status_repo.get("dgt_radars_v1")
        if src and src.staleAfterSeconds:
            stale_after = src.staleAfterSeconds
        item.freshness = compute_freshness(last_success_at=item.observedAt, stale_after_seconds=stale_after, now=now)
        return Envelope(data=speed_control_to_out(item), meta=Meta(generatedAt=now))

    @app.get("/api/v1/geocode", response_model=GeocodeEnvelope, tags=["routing"])
    def geocode(
        q: str = Query(min_length=1, max_length=200, description="Place name to search (Spain-biased)"),
        limit: int = Query(default=5, ge=1, le=10),
    ) -> GeocodeEnvelope:
        from nomecontroles_api.adapters.photon import PhotonGeocoder

        geocoder = PhotonGeocoder(
            base_url=app_settings.routing_photon_url,
            timeout_seconds=app_settings.routing_photon_timeout_seconds,
        )
        try:
            result = geocoder.search(q, limit=limit)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Geocoder unavailable: {_safe_error(exc)}")
        return GeocodeEnvelope(
            data=[place_to_out(p) for p in result.places],
            meta=GeocodeMeta(generatedAt=_now(), coverage=result.coverage, failedZones=result.failed_zones or None),
        )

    @app.get("/api/v1/routes", response_model=Envelope[RouteOut], tags=["routing"])
    def get_route(
        from_lon: float = Query(ge=-180.0, le=180.0),
        from_lat: float = Query(ge=-90.0, le=90.0),
        to_lon: float = Query(ge=-180.0, le=180.0),
        to_lat: float = Query(ge=-90.0, le=90.0),
    ) -> Envelope[RouteOut]:
        from nomecontroles_api.adapters.osrm import OSRMRouter

        router = OSRMRouter(
            base_url=app_settings.routing_osrm_url,
            timeout_seconds=app_settings.routing_osrm_timeout_seconds,
        )
        try:
            route = router.route(from_lon, from_lat, to_lon, to_lat)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Router unavailable: {_safe_error(exc)}")
        return Envelope(data=route_to_out(route), meta=Meta(generatedAt=_now()))

    # ------------------------------------------------------------------
    # Private admin (Phase 1: single administrator, session cookie auth).
    # Every endpoint below validates the session in the backend; hiding UI
    # in the frontend is never sufficient.
    # ------------------------------------------------------------------

    def _proxy_origin_verified(request: Request) -> bool:
        """True only when the request carries the configured proxy secret.

        The secret is injected as ``x-origin-secret`` by the reverse proxy
        itself (from a private environment variable); browsers can never
        present a valid value, and ``set`` semantics on the proxy replace
        any visitor-supplied header. When no secret is configured the
        answer is always False, so header trust can never be enabled by an
        incomplete configuration.
        """
        return proxy_secret_matches(
            request.headers.get(PROXY_ORIGIN_SECRET_HEADER),
            expected_secret=app_settings.proxy_origin_secret,
        )

    def _client_ip(request: Request) -> str:
        # Trusted-proxy path: only when the origin secret verified. The IP
        # itself is still validated (well-formed IPv4/IPv6, bounded length);
        # anything else falls back to the direct peer, exactly as before.
        if _proxy_origin_verified(request):
            proxied = parse_proxy_client_ip(request.headers.get(PROXY_REAL_IP_HEADER))
            if proxied is not None:
                return proxied
        if request.client is not None and request.client.host:
            return request.client.host
        return "unknown"

    def _origin_allowed(request: Request) -> bool:
        """CSRF guard for cookie-authenticated POSTs.

        Browsers always send ``Origin`` on POST fetch. When present it must
        match the configured CORS origins; non-browser callers send no
        ``Origin`` and are unaffected.
        """
        origin = request.headers.get("origin")
        if not origin:
            return True
        return origin in app_settings.cors_origins_list()

    def _current_admin(request: Request) -> Optional[str]:
        store = request.app.state.admin_sessions
        if store is None:
            return None
        return store.get(request.cookies.get(SESSION_COOKIE_NAME))

    def _require_admin(request: Request) -> str:
        username = _current_admin(request)
        if not username:
            raise HTTPException(status_code=401, detail="Authentication required")
        return username

    def _set_session_cookie(response: Response, token: str) -> None:
        response.set_cookie(
            SESSION_COOKIE_NAME,
            token,
            max_age=app_settings.admin_session_max_age_seconds,
            path="/",
            httponly=True,
            samesite="lax",
            secure=app_settings.app_env == "production",
        )

    def _clear_session_cookie(response: Response) -> None:
        response.delete_cookie(
            SESSION_COOKIE_NAME,
            path="/",
            httponly=True,
            samesite="lax",
            secure=app_settings.app_env == "production",
        )

    @app.post("/api/v1/admin/login", response_model=Envelope[AdminSessionData], tags=["admin"])
    def admin_login(credentials: AdminLoginIn, request: Request, response: Response) -> Envelope[AdminSessionData]:
        if not _origin_allowed(request):
            raise HTTPException(status_code=403, detail="Forbidden")
        if not app_settings.admin_auth_is_configured():
            # Operational state, not a credential hint: the deploy has no
            # admin user configured at all.
            raise HTTPException(status_code=503, detail="Admin authentication is not configured")
        limiter: LoginRateLimiter = request.app.state.admin_limiter
        client_ip = _client_ip(request)
        if not limiter.allowed(client_ip):
            raise HTTPException(status_code=429, detail="Too many login attempts")
        limiter.register(client_ip)
        import hmac as _hmac

        try:
            user_ok = _hmac.compare_digest(credentials.username, app_settings.admin_username)
        except (TypeError, ValueError):
            user_ok = False
        pass_ok = verify_password(credentials.password, app_settings.admin_password_hash)
        if not (user_ok and pass_ok):
            # Same message for unknown user and wrong password.
            raise HTTPException(status_code=401, detail="Invalid credentials")
        store: AdminSessionStore = request.app.state.admin_sessions
        token = store.create(
            app_settings.admin_username,
            ttl_seconds=app_settings.admin_session_max_age_seconds,
        )
        _set_session_cookie(response, token)
        return Envelope(
            data=AdminSessionData(username=app_settings.admin_username),
            meta=Meta(generatedAt=_now()),
        )

    @app.post("/api/v1/admin/logout", response_model=Envelope[AdminSessionData], tags=["admin"])
    def admin_logout(request: Request, response: Response) -> Envelope[AdminSessionData]:
        if not _origin_allowed(request):
            raise HTTPException(status_code=403, detail="Forbidden")
        store: AdminSessionStore = request.app.state.admin_sessions
        if store is not None:
            store.revoke(request.cookies.get(SESSION_COOKIE_NAME))
        _clear_session_cookie(response)
        # Idempotent: always 200 so a stale/expired cookie still "logs out".
        return Envelope(
            data=AdminSessionData(username="", authenticated=False),
            meta=Meta(generatedAt=_now()),
        )

    @app.get("/api/v1/admin/me", response_model=Envelope[AdminSessionData], tags=["admin"])
    def admin_me(request: Request) -> Envelope[AdminSessionData]:
        username = _require_admin(request)
        return Envelope(data=AdminSessionData(username=username), meta=Meta(generatedAt=_now()))

    @app.get("/api/v1/admin/overview", response_model=Envelope[AdminOverviewData], tags=["admin"])
    def admin_overview(request: Request) -> Envelope[AdminOverviewData]:
        _require_admin(request)
        services = _services(request)
        now = _now()

        # --- MongoDB: real connectivity probe, never inferred. ---
        if services.mongo_client is None:
            mongo = AdminMongoData(backend="memory", connected=False)
        else:
            import time as _time

            started = _time.perf_counter()
            try:
                services.mongo_client.admin.command("ping")
                latency_ms = (_time.perf_counter() - started) * 1000.0
                mongo = AdminMongoData(backend="mongodb", connected=True, latencyMs=latency_ms)
            except Exception:
                # Sanitized: never expose URI, credentials or driver detail.
                logger.warning("admin.mongo.ping_failed")
                mongo = AdminMongoData(backend="mongodb", connected=False)

        # --- Sources: known keys always present; missing status = unknown. ---
        known_sources = (
            (INCIDENTS_SOURCE_KEY, "DGT (NAP DATEX2 v3.7 incidents)", app_settings.dgt_incidents_stale_after_seconds),
            (CAMERAS_SOURCE_KEY, "DGT (NAP DATEX2 v3.7 cameras)", app_settings.dgt_cameras_stale_after_seconds),
            (RADARS_SOURCE_KEY, "DGT (NAP DATEX2 radares fijos y tramos)", app_settings.dgt_radars_stale_after_seconds),
            (MADRID_TRAFFIC_SOURCE_KEY, "Ayuntamiento de Madrid (tráfico intensidad)", app_settings.madrid_traffic_stale_after_seconds),
        )
        sources: list[AdminSourceData] = []
        for key, fallback_name, stale_after in known_sources:
            stored = services.source_status_repo.get(key)
            if stored is None:
                sources.append(
                    AdminSourceData(
                        sourceKey=key,
                        name=fallback_name,
                        enabled=True,
                        freshness="unavailable",
                    )
                )
                continue
            freshness = compute_freshness(
                last_success_at=stored.lastSuccessAt,
                stale_after_seconds=stored.staleAfterSeconds or stale_after,
                now=now,
            )
            sources.append(
                AdminSourceData(
                    sourceKey=stored.sourceKey,
                    name=stored.name or fallback_name,
                    enabled=stored.enabled,
                    lastAttemptAt=stored.lastAttemptAt,
                    lastSuccessAt=stored.lastSuccessAt,
                    lastErrorAt=stored.lastErrorAt,
                    # Stored sanitized at write time (see _safe_error).
                    lastError=stored.lastError,
                    lastRecordCount=stored.lastRecordCount,
                    lastDurationMs=stored.lastDurationMs,
                    lastRunStatus=stored.lastRunStatus,
                    freshness=freshness,
                )
            )

        # --- Counts: real collection totals (count_documents / len). ---
        counts = AdminCountsData(
            incidents=services.incident_repo.count(),
            cameras=services.camera_repo.count(),
            speedControls=services.speed_control_repo.count() if services.speed_control_repo else 0,
            trafficPoints=services.traffic_point_repo.count() if services.traffic_point_repo else 0,
        )

        return Envelope(
            data=AdminOverviewData(
                api=HealthData(status="ok", service="nomecontroles-api", time=now),
                mongo=mongo,
                sources=sources,
                counts=counts,
            ),
            meta=Meta(generatedAt=now),
        )

    @app.get("/api/v1/admin/runs", response_model=Envelope[list[IngestionRunOut]], tags=["admin"])
    def admin_list_runs(
        request: Request,
        source: Optional[str] = Query(default=None, max_length=100, description="Filter by source key"),
        status: Optional[str] = Query(default=None, description="Filter by run status: running | ok | error"),
        limit: int = Query(default=20, ge=1, le=100),
        offset: int = Query(default=0, ge=0),
    ) -> Envelope[list[IngestionRunOut]]:
        _require_admin(request)
        if status is not None and status not in {"running", "ok", "error"}:
            raise HTTPException(status_code=422, detail="Invalid status (expected running | ok | error)")
        services = _services(request)
        runs, total = services.run_repo.list_runs(source=source, status=status, limit=limit, offset=offset)
        return Envelope(
            data=[ingestion_run_to_out(r) for r in runs],
            meta=Meta(generatedAt=_now(), total=total, limit=limit, offset=offset),
        )

    @app.get("/api/v1/admin/runs/{run_id}", response_model=Envelope[IngestionRunOut], tags=["admin"])
    def admin_get_run(run_id: str, request: Request) -> Envelope[IngestionRunOut]:
        _require_admin(request)
        if len(run_id) > 128:
            raise HTTPException(status_code=404, detail="Run not found")
        services = _services(request)
        run = services.run_repo.get_run(run_id)
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")
        return Envelope(data=ingestion_run_to_out(run), meta=Meta(generatedAt=_now()))

    # Manual triggers (Phase 2) only allow these sources: each maps to an
    # existing ingestion service guarded by the same in-process exclusive
    # lock as the periodic loops. No new execution path is invented and
    # nothing outside the allowlist can be dispatched dynamically.
    _MANUAL_TRIGGER_ALLOWLIST = {INCIDENTS_SOURCE_KEY, CAMERAS_SOURCE_KEY, RADARS_SOURCE_KEY, MADRID_TRAFFIC_SOURCE_KEY}

    @app.post("/api/v1/admin/ingest/{source_key}", response_model=Envelope[IngestionRunOut], tags=["admin"])
    def admin_trigger_ingestion(source_key: str, request: Request) -> Envelope[IngestionRunOut]:
        _require_admin(request)
        if not _origin_allowed(request):
            raise HTTPException(status_code=403, detail="Forbidden")
        if not app_settings.admin_ingest_enabled:
            raise HTTPException(status_code=403, detail="Manual ingestion is disabled")
        if source_key == MADRID_TRAFFIC_SOURCE_KEY and not app_settings.madrid_traffic_enabled:
            raise HTTPException(status_code=403, detail="Madrid traffic source is disabled")
        if source_key not in _MANUAL_TRIGGER_ALLOWLIST:
            raise HTTPException(status_code=404, detail="Unknown source")
        services = _services(request)
        runners = {
            INCIDENTS_SOURCE_KEY: services.ingestion.run_dgt_incidents_once,
            CAMERAS_SOURCE_KEY: services.camera_ingestion.run_dgt_cameras_once,
            RADARS_SOURCE_KEY: services.radar_ingestion.run_dgt_radars_once if services.radar_ingestion else None,
            MADRID_TRAFFIC_SOURCE_KEY: services.madrid_traffic_ingestion.run_madrid_traffic_once if services.madrid_traffic_ingestion else None,
        }
        runner = runners[source_key]
        if runner is None:  # pragma: no cover - wiring guarantees it
            raise HTTPException(status_code=404, detail="Unknown source")
        # The run id is generated here and handed to the service so the
        # record can be identified unequivocally afterwards.
        import uuid as _uuid

        run_id = _uuid.uuid4().hex
        try:
            runner(trigger="manual", run_id=run_id)
        except AlreadyRunningError:
            raise HTTPException(status_code=409, detail="Ingestion already running for this source")
        run = services.run_repo.get_run(run_id) if services.run_repo else None
        # Fallback: ingestion already executed but the run record could not be
        # read back (persistence failure). Use the in-memory finalized run so
        # the response is truthful and never suggests the ingestion did not run.
        if run is None:
            svc = getattr(runner, "__self__", None)
            mem = getattr(svc, "last_run", None)
            if mem is not None and mem.id == run_id:
                run = mem
                # Best-effort: try to persist the finalized record so it does
                # not remain missing/running in storage.
                if services.run_repo is not None:
                    try:
                        services.run_repo.save_run(run)
                    except Exception:
                        logger.warning("admin.run_record_persist_retry_failed source=%s", source_key)
            else:
                logger.warning("admin.run_record_missing source=%s", source_key)
                raise HTTPException(status_code=500, detail="Ingestion ran but its run record could not be read back")
        elif run.status == "running":
            # Final persistence may have failed while the in-memory run finished.
            svc = getattr(runner, "__self__", None)
            mem = getattr(svc, "last_run", None)
            if mem is not None and mem.id == run_id and mem.status in ("ok", "error"):
                run = mem
                if services.run_repo is not None:
                    try:
                        services.run_repo.save_run(run)
                    except Exception:
                        logger.warning("admin.run_record_persist_retry_failed source=%s", source_key)
        return Envelope(data=ingestion_run_to_out(run), meta=Meta(generatedAt=_now()))


    return app
