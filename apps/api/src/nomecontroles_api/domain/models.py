from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, model_validator


Severity = Literal["critical", "moderate", "minor", "info", "unknown"]
IncidentStatus = Literal["active", "cleared", "scheduled", "unknown"]
Category = Literal[
    "accident",
    "works",
    "congestion",
    "closure",
    "weather",
    "restriction",
    "obstruction",
    "other",
    "unknown",
]
#: Deterministic subtype derived from DATEX2 (HU-011). Optional: null means
#: insufficient/ambiguous evidence. Never "unknown" as a value.
IncidentSubtype = Literal[
    "road_closure",
    "lane_closure",
    "alternating_traffic",
    "lane_restriction",
    "roadworks",
    "speed_restriction",
    "traffic_restriction",
    "accident",
    "congestion",
    "obstruction",
    "weather",
]

# Single source of truth for subtype catalog (HU-011 / P3-1 consolidation).
KNOWN_INCIDENT_SUBTYPES: set[str] = set(IncidentSubtype.__args__)  # type: ignore[attr-defined]
SourceKind = Literal["official", "demo", "community"]
Freshness = Literal["live", "stale", "unavailable", "demo"]
#: Operational lifecycle of an incident (derived, never persisted as state).
#: - ``current``: active and observed within the freshness window.
#: - ``unseen``: known before but not observed recently (never auto-resolved).
#: - ``resolved``: explicitly confirmed as finished by a reliable source signal
#:   or an authorized administrative action; kept only for a retention window.
#: There is no permanent "historic" state: old unseen/resolved records are
#: purged by a controlled retention job.
Lifecycle = Literal["current", "unseen", "resolved"]

#: Unified freshness/lifecycle threshold (seconds). An incident is ``current``
#: only while its last valid observation is this recent. Default 20 min for a
#: 10-min polling cadence (>= 2 missed cycles of margin). Configurable via
#: ``DGT_INCIDENTS_STALE_AFTER_SECONDS``; this constant is the fallback default.
INCIDENT_CURRENT_THRESHOLD_SECONDS = 1200
#: Retention windows (hours). Unseen is measured from last valid observation;
#: resolved from the explicit resolution timestamp. Purge never touches current.
INCIDENT_UNSEEN_RETENTION_HOURS = 48
INCIDENT_RESOLVED_RETENTION_HOURS = 48
# Backwards-compat name kept for imports; no "historic" lifecycle exists.
INCIDENT_HISTORIC_AFTER_DAYS = 0
CameraStatus = Literal["available", "unavailable", "unknown"]
ImageAvailability = Literal["available", "unavailable", "unknown", "stale_check"]
ImageCheckMethod = Literal["head", "range_get", "get"]
#: Published speed-control device kinds (DGT radars catalogue).
#: ``fixed`` = published cinemometer cabin (CabinasCinemometro point);
#: ``section`` = average-speed controlled stretch (CinemometrosVelocidadMedia linear).
SpeedControlKind = Literal["fixed", "section"]


class SourceRef(BaseModel):
    name: str
    kind: SourceKind = "official"
    url: Optional[str] = None


class GeoJSONGeometry(BaseModel):
    type: Literal["Point", "LineString"]
    coordinates: list[Any]


class Incident(BaseModel):
    id: str
    sourceId: str
    road: str
    title: str
    description: str = ""
    location: str = ""
    province: Optional[str] = None
    municipality: Optional[str] = None
    autonomousCommunity: Optional[str] = None
    direction: Optional[str] = None
    severity: Severity = "unknown"
    status: IncidentStatus = "unknown"
    category: Category = "unknown"
    #: Normalized subtype derived from DATEX2 evidence (HU-011). None means
    #: insufficient/ambiguous evidence. Derived field, never source of truth.
    #:
    #: Stored as Optional[str] (not strict Literal) so legacy/out-of-catalog
    #: values do not break document reads (P2-1). Unknown values are normalized
    #: to None and preserved in ``raw.subtypeOriginalUnknown`` when viable.
    subtype: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def _normalize_unknown_subtype(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        if "subtype" not in data:
            return data
        value = data.get("subtype")
        if value is None or (isinstance(value, str) and value in KNOWN_INCIDENT_SUBTYPES):
            return data
        # Unknown/out-of-catalog: normalize subtype to null so old/dirty docs
        # remain readable. Preserve the original subtype in raw when viable:
        # - raw is dict: copy and add subtypeOriginalUnknown.
        # - raw is missing: create dict with subtypeOriginalUnknown.
        # - raw is present but invalid (not dict): do NOT replace/mask it; keep
        #   raw as-is so Pydantic reports the real raw validation error.
        out = dict(data)
        if "raw" not in out:
            out["raw"] = {"subtypeOriginalUnknown": value}
        elif isinstance(out.get("raw"), dict):
            raw = dict(out["raw"])
            raw.setdefault("subtypeOriginalUnknown", value)
            out["raw"] = raw
        # else: raw present but invalid type -> leave untouched (P2-1 edge fix)
        out["subtype"] = None
        return out
    reportedAt: Optional[datetime] = None
    updatedAt: Optional[datetime] = None
    startAt: Optional[datetime] = None
    endAt: Optional[datetime] = None
    geometry: Optional[GeoJSONGeometry] = None
    laneInfo: Optional[str] = None
    source: SourceRef
    observedAt: Optional[datetime] = None
    #: First observation by Nomecontroles. Set on insert only, never
    #: overwritten (D6/D7). Absent on pre-existing records: use
    #: ``reportedAt`` only as an explicitly approximate fallback, never
    #: as a confirmed first observation.
    firstSeenAt: Optional[datetime] = None
    #: Explicit confirmation of resolution. Set only on explicit
    #: resolution (D4/D6); absence from a feed never sets it, and a later
    #: ``active`` observation does not clear it without a reopen policy.
    resolvedAt: Optional[datetime] = None
    #: Id of the ingestion run that last observed this incident (T3
    #: traceability). Absent on pre-existing records.
    lastRunId: Optional[str] = None
    freshness: Freshness = "unavailable"
    raw: dict[str, Any] = Field(default_factory=dict)


class Camera(BaseModel):
    """Normalized traffic camera.

    The DGT DevicePublication feed exposes no per-device operational status,
    so ``status`` stays ``unknown`` unless a source provides it. ``imageUrl``
    carries the feed's ``fse:deviceUrl`` as plain metadata (validated
    http/https only): the API never downloads, stores, proxies or re-encodes
    the image — the browser fetches it directly from DGT (hotlink).
    """

    id: str
    sourceId: str
    name: str
    road: str
    roadDestination: Optional[str] = None
    kilometerPoint: Optional[float] = None
    province: Optional[str] = None
    direction: Optional[str] = None
    status: CameraStatus = "unknown"
    geometry: Optional[GeoJSONGeometry] = None
    source: SourceRef
    observedAt: Optional[datetime] = None
    lastUpdateAt: Optional[datetime] = None
    # Direct image URL published by the feed (hotlink only, may be absent).
    # Only https://etraffic.dgt.es is accepted (see adapter validation).
    imageUrl: Optional[str] = None
    freshness: Freshness = "unavailable"
    raw: dict[str, Any] = Field(default_factory=dict)



class CameraImageCheck(BaseModel):
    """Last observed remote availability of a camera image (metadata only).

    This is NOT image freshness/capture time and NOT browser load success.
    It only records whether the DGT image URL looked available at check time.
    """

    cameraId: str
    sourceId: str
    imageUrl: str
    status: ImageAvailability = "unknown"
    checkedAt: Optional[datetime] = None
    checkMethod: Optional[ImageCheckMethod] = None
    httpStatus: Optional[int] = None
    contentType: Optional[str] = None
    contentLength: Optional[int] = None
    lastModified: Optional[str] = None
    latencyMs: Optional[int] = None
    errorCode: Optional[str] = None
    # D3a pilot (internal): identity-of-bytes fingerprint. Optional for compat.
    contentSha256: Optional[str] = None
    contentBytes: Optional[int] = None
    contentCheckedAt: Optional[datetime] = None
    consecutiveSameContentCount: Optional[int] = None
    lastDifferentContentAt: Optional[datetime] = None
    contentErrorCode: Optional[str] = None


class SpeedControl(BaseModel):
    """Officially published speed-control location (DGT radars catalogue).

    The NAP DATEX2 v1.0 ``PredefinedLocationsPublication`` feed publishes two
    device sets: ``CabinasCinemometro`` (fixed cinemometer cabins, Point) and
    ``CinemometrosVelocidadMedia`` (average-speed controlled stretches,
    Linear). ``kind`` distinguishes them explicitly.

    Honesty constraints, enforced by the adapter and surfaced in the UI:
    - A ``fixed`` record is a *published cabin*, not proof that a working
      radar is installed or active there.
    - The feed carries no speed limits: ``speedLimitKmh`` is always None.
    - Kilometre points derive from ``referencePointDistance`` (meters / 1000).
    - ``feedPublicationTime`` is the DGT publication timestamp of the fetched
      snapshot (may be old); ``observedAt`` is our own observation time.
    """

    id: str
    sourceId: str
    kind: SpeedControlKind
    name: str
    road: str
    kilometerPoint: Optional[float] = None
    kilometerPointEnd: Optional[float] = None
    province: Optional[str] = None
    provinceIne: Optional[str] = None
    direction: Optional[str] = None
    geometry: Optional[GeoJSONGeometry] = None
    source: SourceRef
    observedAt: Optional[datetime] = None
    feedPublicationTime: Optional[datetime] = None
    freshness: Freshness = "unavailable"
    raw: dict[str, Any] = Field(default_factory=dict)


class Place(BaseModel):
    """Normalized geocoding result (provider-agnostic).

    Coordinates are the provider's best point for the named place — a city
    centroid, never a precise address the provider didn't return.
    """

    id: str
    name: str
    detail: str = ""
    lat: float
    lon: float
    kind: str = "place"
    source: SourceRef


class RoutePath(BaseModel):
    """Normalized road route between two coordinates (provider-agnostic).

    ``distanceM``/``durationS`` are the provider's estimates for driving the
    returned geometry — calculated values, not official measurements.
    """

    distanceM: float
    durationS: float
    geometry: GeoJSONGeometry
    waypoints: list[list[float]] = Field(default_factory=list)
    source: SourceRef


TrafficReliability = Literal["reliable", "unreliable", "unknown"]


class TrafficPoint(BaseModel):
    """Normalized traffic intensity measurement point (Madrid municipal feed).

    sourceId is the stable PM identifier (idelem). feedTimestamp is the
    snapshot timestamp published by the feed (Europe/Madrid local time
    parsed to UTC); observedAt is Nomecontroles' own observation time.
    originalX/originalY preserve source projected coordinates; geometry is
    the converted WGS84 Point (lon,lat) when conversion is possible.
    When error is True (source reports error=S) the measurement is
    unreliable and must not be presented as valid traffic state.
    """

    id: str
    sourceId: str
    name: str
    roadLabel: Optional[str] = None
    direction: Optional[str] = None
    pointType: str = "unknown"
    intensity: Optional[int] = None
    occupancy: Optional[float] = None
    load: Optional[int] = None
    serviceLevel: Optional[int] = None
    saturationIntensity: Optional[int] = None
    error: bool = False
    reliability: TrafficReliability = "unknown"
    subarea: Optional[str] = None
    accessId: Optional[str] = None
    originalX: Optional[float] = None
    originalY: Optional[float] = None
    geometry: Optional[GeoJSONGeometry] = None
    source: SourceRef
    observedAt: Optional[datetime] = None
    feedTimestamp: Optional[datetime] = None
    freshness: Freshness = "unavailable"
    raw: dict[str, Any] = Field(default_factory=dict)


class SourceStatus(BaseModel):
    sourceKey: str
    name: str
    kind: SourceKind = "official"
    url: str
    enabled: bool = True
    lastAttemptAt: Optional[datetime] = None
    lastSuccessAt: Optional[datetime] = None
    lastErrorAt: Optional[datetime] = None
    lastError: Optional[str] = None
    lastRecordCount: Optional[int] = None
    lastDurationMs: Optional[int] = None
    lastRunStatus: Optional[Literal["ok", "error"]] = None
    freshness: Freshness = "unavailable"
    staleAfterSeconds: int = 1200


RunStatus = Literal["running", "ok", "error"]
RunTrigger = Literal["scheduled", "manual"]


class IngestionRun(BaseModel):
    """One recorded ingestion execution (Phase 2 history).

    Only what the ingestion services actually observe is stored: no
    invented fields, no reconstructed results. A run is recorded as
    ``running`` when it starts and updated to its final status only when
    it really finishes (success or failure). ``error`` is sanitized at
    write time (see ``_safe_error``), never a raw exception message.
    Skipped records are not reported by the adapters, so no such counter
    exists here by design.
    """

    id: str
    sourceKey: str
    sourceName: str
    trigger: RunTrigger = "scheduled"
    startedAt: datetime
    finishedAt: Optional[datetime] = None
    durationMs: Optional[int] = None
    status: RunStatus = "running"
    recordsProcessed: Optional[int] = None
    recordsInserted: Optional[int] = None
    recordsUpdated: Optional[int] = None
    error: Optional[str] = None


def compute_freshness(
    *,
    last_success_at: Optional[datetime],
    stale_after_seconds: int,
    now: Optional[datetime] = None,
) -> Freshness:
    if last_success_at is None:
        return "unavailable"
    now = now or datetime.now(timezone.utc)
    if last_success_at.tzinfo is None:
        last_success_at = last_success_at.replace(tzinfo=timezone.utc)
    age = (now - last_success_at).total_seconds()
    return "live" if age <= stale_after_seconds else "stale"


def _as_aware(value: datetime) -> datetime:
    """Treat naive datetimes as UTC (same convention as compute_freshness)."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def compute_lifecycle(
    *,
    status: str,
    observed_at: Optional[datetime],
    resolved_at: Optional[datetime],
    now: Optional[datetime] = None,
    fresh_after_seconds: int = INCIDENT_CURRENT_THRESHOLD_SECONDS,
    historic_after_days: int = INCIDENT_HISTORIC_AFTER_DAYS,  # kept for signature compat; unused
) -> Lifecycle:
    """Derive the operational lifecycle of an incident.

    Precedence is strict: explicit resolution first, freshness second.
    ``resolved`` requires ``resolved_at`` to be set — absence from a feed
    never resolves, and a ``cleared`` status alone (without ``resolved_at``)
    does not count as an explicit confirmation. Missing or naive dates are
    handled defensively: absent ``observed_at`` can never be ``current``,
    naive datetimes are read as UTC.

    Only ``status == "active"`` can be ``current``. Recent ``scheduled`` or
    ``unknown`` observations are intentionally classified as ``unseen`` (not
    resolved, but not actively current) to avoid presenting unconfirmed states
    as active traffic.

    There is no permanent "historic" state: retention/purge handles old
    ``unseen``/``resolved`` records outside the lifecycle classification.
    """
    moment = _as_aware(now) if now is not None else datetime.now(timezone.utc)
    if resolved_at is not None:
        return "resolved"
    if status == "active" and observed_at is not None:
        observed_age = (moment - _as_aware(observed_at)).total_seconds()
        if observed_age <= fresh_after_seconds:
            return "current"
    return "unseen"
