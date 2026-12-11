from __future__ import annotations

from typing import Optional, Protocol

from nomecontroles_api.domain.models import Incident, SourceStatus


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
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[Incident], int]:
        ...

    def get_incident(self, incident_id: str) -> Optional[Incident]:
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
