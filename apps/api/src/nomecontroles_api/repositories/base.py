from __future__ import annotations

from datetime import datetime
from typing import Optional, Protocol

from nomecontroles_api.domain.models import Camera, Incident, IngestionRun, SourceStatus, SpeedControl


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

    def mark_missing_as_cleared(self, source_key: str, seen_source_ids: set[str], observed_at) -> int:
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
