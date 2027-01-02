from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Literal, Optional, TypeVar

from pydantic import BaseModel, Field

from nomecontroles_api.domain.models import (
    Camera,
    CameraImageCheck,
    Freshness,
    Incident,
    IngestionRun,
    Place,
    RoutePath,
    SourceStatus,
    SpeedControl,
    TrafficPoint,
)

T = TypeVar("T")


class Meta(BaseModel):
    generatedAt: datetime
    total: Optional[int] = None
    limit: Optional[int] = None
    offset: Optional[int] = None


class Envelope(BaseModel, Generic[T]):
    data: T
    meta: Meta


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class ErrorEnvelope(BaseModel):
    error: ErrorBody


class HealthData(BaseModel):
    status: str
    service: str
    time: datetime


class StatusData(BaseModel):
    status: str
    version: str
    time: datetime
    sources: list[SourceStatus]


class IncidentOut(BaseModel):
    """API response model. Compatible with frontend fields and includes extra metadata."""

    id: str
    road: str
    title: str
    description: str = ""
    location: str = ""
    province: Optional[str] = None
    municipality: Optional[str] = None
    autonomousCommunity: Optional[str] = None
    direction: Optional[str] = None
    severity: str
    status: str
    category: str
    #: Normalized DATEX2 subtype (HU-011). Optional; null when no evidence.
    subtype: Optional[str] = None
    reportedAt: Optional[datetime] = None
    updatedAt: Optional[datetime] = None
    startAt: Optional[datetime] = None
    endAt: Optional[datetime] = None
    geometry: Optional[dict[str, Any]] = None
    laneInfo: Optional[str] = None
    source: dict[str, Any]
    observedAt: Optional[datetime] = None
    freshness: Freshness
    firstSeenAt: Optional[datetime] = None
    resolvedAt: Optional[datetime] = None
    lastRunId: Optional[str] = None
    #: Operational lifecycle derived on read (current | unseen | resolved |
    #: historic). Never persisted; computed from status/observedAt/resolvedAt.
    lifecycle: Optional[str] = None


def incident_to_out(incident: Incident, *, lifecycle: Optional[str] = None) -> IncidentOut:
    return IncidentOut(
        id=incident.id,
        road=incident.road,
        title=incident.title,
        description=incident.description,
        location=incident.location,
        province=incident.province,
        municipality=incident.municipality,
        autonomousCommunity=incident.autonomousCommunity,
        direction=incident.direction,
        severity=incident.severity,
        status=incident.status,
        category=incident.category,
        subtype=incident.subtype,
        reportedAt=incident.reportedAt,
        updatedAt=incident.updatedAt,
        startAt=incident.startAt,
        endAt=incident.endAt,
        geometry=incident.geometry.model_dump() if incident.geometry else None,
        laneInfo=incident.laneInfo,
        source=incident.source.model_dump(),
        observedAt=incident.observedAt,
        freshness=incident.freshness,
        firstSeenAt=incident.firstSeenAt,
        resolvedAt=incident.resolvedAt,
        lastRunId=incident.lastRunId,
        lifecycle=lifecycle,
    )


class CameraImageAvailabilityOut(BaseModel):
    status: Literal["available", "unavailable", "unknown", "stale_check"]
    checkedAt: Optional[datetime] = None
    checkMethod: Optional[Literal["head", "range_get", "get"]] = None
    httpStatus: Optional[int] = None
    latencyMs: Optional[int] = None
    contentType: Optional[str] = None
    errorCode: Optional[str] = None


class CameraOut(BaseModel):
    """API response model for traffic cameras (metadata + hotlink image URL)."""

    id: str
    sourceId: str
    name: str
    road: str
    roadDestination: Optional[str] = None
    kilometerPoint: Optional[float] = None
    province: Optional[str] = None
    direction: Optional[str] = None
    status: str
    geometry: Optional[dict[str, Any]] = None
    source: dict[str, Any]
    observedAt: Optional[datetime] = None
    lastUpdateAt: Optional[datetime] = None
    imageUrl: Optional[str] = None
    freshness: Freshness
    imageAvailability: Optional[CameraImageAvailabilityOut] = None


def camera_image_availability_to_out(
    check: CameraImageCheck | None,
    *,
    stale_after_seconds: int,
    now: datetime | None = None,
) -> CameraImageAvailabilityOut | None:
    if check is None:
        return None
    now = now or datetime.now(timezone.utc)
    status = check.status
    if check.checkedAt is not None:
        age = (now - check.checkedAt).total_seconds()
        if age > stale_after_seconds:
            status = "stale_check"
    return CameraImageAvailabilityOut(
        status=status,
        checkedAt=check.checkedAt,
        checkMethod=check.checkMethod,
        httpStatus=check.httpStatus,
        latencyMs=check.latencyMs,
        contentType=check.contentType,
        errorCode=check.errorCode,
    )


def camera_to_out(
    camera: Camera,
    *,
    image_check: CameraImageCheck | None = None,
    image_check_stale_after_seconds: int = 3600,
    now: datetime | None = None,
) -> CameraOut:
    return CameraOut(
        id=camera.id,
        sourceId=camera.sourceId,
        name=camera.name,
        road=camera.road,
        roadDestination=camera.roadDestination,
        kilometerPoint=camera.kilometerPoint,
        province=camera.province,
        direction=camera.direction,
        status=camera.status,
        geometry=camera.geometry.model_dump() if camera.geometry else None,
        source=camera.source.model_dump(),
        observedAt=camera.observedAt,
        lastUpdateAt=camera.lastUpdateAt,
        imageUrl=camera.imageUrl,
        freshness=camera.freshness,
        imageAvailability=camera_image_availability_to_out(
            image_check,
            stale_after_seconds=image_check_stale_after_seconds,
            now=now,
        ),
    )


class SpeedControlOut(BaseModel):
    """API response model for officially published speed-control locations.

    ``kind`` is ``fixed`` (published cinemometer cabin — not proof of an
    installed/active radar) or ``section`` (average-speed controlled stretch).
    The feed provides no speed limits: ``speedLimitKmh`` is always null and is
    exposed only so clients never invent one.
    """

    id: str
    sourceId: str
    kind: str
    name: str
    road: str
    kilometerPoint: Optional[float] = None
    kilometerPointEnd: Optional[float] = None
    province: Optional[str] = None
    provinceIne: Optional[str] = None
    direction: Optional[str] = None
    speedLimitKmh: Optional[float] = None
    geometry: Optional[dict[str, Any]] = None
    source: dict[str, Any]
    observedAt: Optional[datetime] = None
    feedPublicationTime: Optional[datetime] = None
    freshness: Freshness


def speed_control_to_out(control: SpeedControl) -> SpeedControlOut:
    return SpeedControlOut(
        id=control.id,
        sourceId=control.sourceId,
        kind=control.kind,
        name=control.name,
        road=control.road,
        kilometerPoint=control.kilometerPoint,
        kilometerPointEnd=control.kilometerPointEnd,
        province=control.province,
        provinceIne=control.provinceIne,
        direction=control.direction,
        speedLimitKmh=None,
        geometry=control.geometry.model_dump() if control.geometry else None,
        source=control.source.model_dump(),
        observedAt=control.observedAt,
        feedPublicationTime=control.feedPublicationTime,
        freshness=control.freshness,
    )


class PlaceOut(BaseModel):
    """Normalized geocoding result (provider point, not a verified address)."""

    id: str
    name: str
    detail: str = ""
    lat: float
    lon: float
    kind: str
    source: dict[str, Any]


class GeocodeMeta(Meta):
    coverage: Optional[str] = None
    failedZones: Optional[list[str]] = None


class GeocodeEnvelope(BaseModel):
    data: list[PlaceOut]
    meta: GeocodeMeta


def place_to_out(place: Place) -> PlaceOut:
    return PlaceOut(
        id=place.id,
        name=place.name,
        detail=place.detail,
        lat=place.lat,
        lon=place.lon,
        kind=place.kind,
        source=place.source.model_dump(),
    )


class RouteOut(BaseModel):
    """Normalized road route: provider-calculated geometry and estimates.

    ``distanceM``/``durationS`` are driving estimates for the returned
    geometry — calculated values, never official measurements.
    """

    distanceM: float
    durationS: float
    geometry: dict[str, Any]
    waypoints: list[list[float]]
    source: dict[str, Any]


def route_to_out(route: RoutePath) -> RouteOut:
    return RouteOut(
        distanceM=route.distanceM,
        durationS=route.durationS,
        geometry=route.geometry.model_dump(),
        waypoints=route.waypoints,
        source=route.source.model_dump(),
    )


class AdminLoginIn(BaseModel):
    """Login credentials. Bounded so oversized bodies fail fast as 422."""

    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=512)


class AdminSessionData(BaseModel):
    username: str
    authenticated: bool = True


class AdminMongoData(BaseModel):
    backend: str
    connected: bool
    latencyMs: Optional[float] = None


class AdminSourceData(BaseModel):
    sourceKey: str
    name: str
    enabled: bool = True
    lastAttemptAt: Optional[datetime] = None
    lastSuccessAt: Optional[datetime] = None
    lastErrorAt: Optional[datetime] = None
    lastError: Optional[str] = None
    lastRecordCount: Optional[int] = None
    lastDurationMs: Optional[int] = None
    lastRunStatus: Optional[str] = None
    freshness: Freshness


class AdminCountsData(BaseModel):
    incidents: int
    cameras: int
    speedControls: int
    trafficPoints: int = 0


class IngestionRunOut(BaseModel):
    """One recorded ingestion execution. Only persisted, observed data."""

    id: str
    sourceKey: str
    sourceName: str
    trigger: str
    startedAt: datetime
    finishedAt: Optional[datetime] = None
    durationMs: Optional[int] = None
    status: str
    recordsProcessed: Optional[int] = None
    recordsInserted: Optional[int] = None
    recordsUpdated: Optional[int] = None
    error: Optional[str] = None


def ingestion_run_to_out(run: IngestionRun) -> IngestionRunOut:
    return IngestionRunOut(
        id=run.id,
        sourceKey=run.sourceKey,
        sourceName=run.sourceName,
        trigger=run.trigger,
        startedAt=run.startedAt,
        finishedAt=run.finishedAt,
        durationMs=run.durationMs,
        status=run.status,
        recordsProcessed=run.recordsProcessed,
        recordsInserted=run.recordsInserted,
        recordsUpdated=run.recordsUpdated,
        error=run.error,
    )


class TrafficPointOut(BaseModel):
    """API response model for a Madrid traffic intensity measurement point."""

    id: str
    sourceId: str
    name: str
    roadLabel: Optional[str] = None
    direction: Optional[str] = None
    pointType: str
    intensity: Optional[int] = None
    occupancy: Optional[float] = None
    load: Optional[int] = None
    serviceLevel: Optional[int] = None
    saturationIntensity: Optional[int] = None
    error: bool = False
    reliability: str
    subarea: Optional[str] = None
    accessId: Optional[str] = None
    originalX: Optional[float] = None
    originalY: Optional[float] = None
    geometry: Optional[dict[str, Any]] = None
    source: dict[str, Any]
    observedAt: Optional[datetime] = None
    feedTimestamp: Optional[datetime] = None
    freshness: Freshness


def traffic_point_to_out(point: TrafficPoint) -> TrafficPointOut:
    return TrafficPointOut(
        id=point.id,
        sourceId=point.sourceId,
        name=point.name,
        roadLabel=point.roadLabel,
        direction=point.direction,
        pointType=point.pointType,
        intensity=point.intensity,
        occupancy=point.occupancy,
        load=point.load,
        serviceLevel=point.serviceLevel,
        saturationIntensity=point.saturationIntensity,
        error=point.error,
        reliability=point.reliability,
        subarea=point.subarea,
        accessId=point.accessId,
        originalX=point.originalX,
        originalY=point.originalY,
        geometry=point.geometry.model_dump() if point.geometry else None,
        source=point.source.model_dump(),
        observedAt=point.observedAt,
        feedTimestamp=point.feedTimestamp,
        freshness=point.freshness,
    )


class AdminOverviewData(BaseModel):
    api: HealthData
    mongo: AdminMongoData
    sources: list[AdminSourceData]
    counts: AdminCountsData
