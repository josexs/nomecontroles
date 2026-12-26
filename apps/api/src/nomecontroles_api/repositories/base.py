from __future__ import annotations

from datetime import datetime
from typing import Optional, Protocol

from nomecontroles_api.domain.models import (
    Camera,
    CameraImageCheck,
    Incident,
    IngestionRun,
    SourceStatus,
    SpeedControl,
    TrafficPoint,
)


class IncidentRepository(Protocol):
    def upsert_incidents(self, source_key: str, incidents: list[Incident]) -> dict[str, int]:
        ...

    def list_incidents(
        self,
        *,
        road: Optional[str] = None,
        province: Optional[str] = None,
        category: Optional[str] = None,
        severity: Optional[str] = None,
        status: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
        lifecycle: Optional[str] = None,
        lifecycle_now: Optional[datetime] = None,
        fresh_after_seconds: int | None = None,
        observed_after: Optional[datetime] = None,
        observed_before: Optional[datetime] = None,
        resolved: Optional[bool] = None,
        sort: str = "observed",
    ) -> tuple[list[Incident], int]:
        ...

    def get_incident(self, incident_id: str) -> Optional[Incident]:
        ...

    def count(self) -> int:
        """Total records in the collection (no filter)."""
        ...

    def purge_incidents(
        self,
        *,
        now: datetime,
        fresh_after_seconds: int,
        unseen_retention_hours: int,
        resolved_retention_hours: int,
        batch_size: int = 500,
        dry_run: bool = False,
    ) -> dict[str, int]:
        """Delete old unseen/resolved incidents safely. Returns counters."""
        ...


class SourceStatusRepository(Protocol):
    def get(self, source_key: str) -> Optional[SourceStatus]:
        ...

    def upsert(self, status: SourceStatus) -> None:
        ...

    def list(self) -> list[SourceStatus]:
        ...


class CameraRepository(Protocol):
    def upsert_cameras(self, source_key: str, cameras: list[Camera]) -> dict[str, int]:
        ...

    def list_cameras(
        self,
        *,
        road: Optional[str] = None,
        province: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[Camera], int]:
        ...

    def get_camera(self, camera_id: str) -> Optional[Camera]:
        ...

    def get_camera_by_source_id(self, source_name: str, source_id: str) -> Optional[Camera]:
        ...

    def count(self) -> int:
        """Total records in the collection (no filter)."""
        ...


class SpeedControlRepository(Protocol):
    def upsert_speed_controls(self, source_key: str, controls: list[SpeedControl]) -> dict[str, int]:
        ...

    def list_speed_controls(
        self,
        *,
        road: Optional[str] = None,
        province: Optional[str] = None,
        kind: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[SpeedControl], int]:
        ...

    def get_speed_control(self, control_id: str) -> Optional[SpeedControl]:
        ...

    def count(self) -> int:
        """Total records in the collection (no filter)."""
        ...


class TrafficPointRepository(Protocol):
    def upsert_traffic_points(self, source_key: str, points: list[TrafficPoint]) -> dict[str, int]:
        ...

    def list_traffic_points(
        self,
        *,
        q: Optional[str] = None,
        reliability: Optional[str] = None,
        level_min: Optional[int] = None,
        level_max: Optional[int] = None,
        has_error: Optional[bool] = None,
        bbox: Optional[tuple[float, float, float, float]] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[TrafficPoint], int]:
        ...

    def get_traffic_point(self, point_id: str) -> Optional[TrafficPoint]:
        ...

    def count(self) -> int:
        ...


class IngestionRunRepository(Protocol):
    def save_run(self, run: IngestionRun) -> None:
        """Insert a new run or replace the stored record with the same id."""
        ...

    def get_run(self, run_id: str) -> Optional[IngestionRun]:
        ...

    def list_runs(
        self,
        *,
        source: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[IngestionRun], int]:
        """Newest first. Returns (page, total matching)."""
        ...


class CameraImageCheckRepository(Protocol):
    def upsert(self, check: CameraImageCheck) -> None:
        ...

    def apply_probe_observation(
        self,
        check: CameraImageCheck,
        *,
        fingerprint_enabled: bool = False,
        fingerprint_computed: bool = False,
        content_sha256: str | None = None,
        content_bytes: int | None = None,
        content_checked_at: datetime | None = None,
        content_error_code: str | None = None,
    ) -> None:
        ...

    def get_by_camera_id(self, camera_id: str) -> Optional[CameraImageCheck]:
        ...

    def list_by_camera_ids(self, camera_ids: list[str]) -> dict[str, CameraImageCheck]:
        ...
