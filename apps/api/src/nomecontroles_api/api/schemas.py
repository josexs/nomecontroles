from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Optional, TypeVar

from pydantic import BaseModel, Field

from nomecontroles_api.domain.models import Camera, Freshness, Incident, SourceStatus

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
    reportedAt: Optional[datetime] = None
    updatedAt: Optional[datetime] = None
    startAt: Optional[datetime] = None
    endAt: Optional[datetime] = None
    geometry: Optional[dict[str, Any]] = None
    laneInfo: Optional[str] = None
    source: dict[str, Any]
    observedAt: Optional[datetime] = None
    freshness: Freshness


def incident_to_out(incident: Incident) -> IncidentOut:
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
        reportedAt=incident.reportedAt,
        updatedAt=incident.updatedAt,
        startAt=incident.startAt,
        endAt=incident.endAt,
        geometry=incident.geometry.model_dump() if incident.geometry else None,
        laneInfo=incident.laneInfo,
        source=incident.source.model_dump(),
        observedAt=incident.observedAt,
        freshness=incident.freshness,
    )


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


def camera_to_out(camera: Camera) -> CameraOut:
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
    )
