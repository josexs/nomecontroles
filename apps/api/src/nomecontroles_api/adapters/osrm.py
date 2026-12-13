from __future__ import annotations

import logging
from urllib.parse import urlparse

import httpx

from nomecontroles_api.domain.models import GeoJSONGeometry, RoutePath, SourceRef

logger = logging.getLogger(__name__)

SOURCE_NAME = "OSRM routing (demo server)"
SOURCE_URL = "https://router.project-osrm.org/"


def _valid_coord(lon: float, lat: float) -> bool:
    try:
        lon_f = float(lon)
        lat_f = float(lat)
    except (TypeError, ValueError):
        return False
    import math

    if not (math.isfinite(lon_f) and math.isfinite(lat_f)):
        return False
    return -180.0 <= lon_f <= 180.0 and -90.0 <= lat_f <= 90.0


class OSRMRouter:
    """Keyless OSRM route calculation (public demo server, driving profile).

    HTTP hardening mirrors the DGT adapters: bounded body, timeout, explicit
    User-Agent. The demo server carries no SLA (see docs/DATA-SOURCES.md):
    usable for low-volume/dev lookups; self-host OSRM for anything heavier.
    Responses are validated (code Ok, one route, finite distance/duration,
    sane LineString) — never passed through blindly.
    """

    def __init__(
        self,
        base_url: str = "https://router.project-osrm.org",
        timeout_seconds: float = 15.0,
        max_bytes: int = 4 * 1024 * 1024,
    ):
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.max_bytes = max_bytes
        self.source = SourceRef(name=SOURCE_NAME, kind="official", url=SOURCE_URL)

    def route(self, from_lon: float, from_lat: float, to_lon: float, to_lat: float) -> RoutePath:
        if not _valid_coord(from_lon, from_lat) or not _valid_coord(to_lon, to_lat):
            raise ValueError("Invalid coordinates")
        if abs(float(from_lon) - float(to_lon)) < 1e-9 and abs(float(from_lat) - float(to_lat)) < 1e-9:
            raise ValueError("Origin and destination are identical")
        parsed = urlparse(self.base_url)
        if parsed.scheme not in {"http", "https"}:
            raise ValueError("Only http/https URLs are allowed")
        coords = f"{from_lon},{from_lat};{to_lon},{to_lat}"
        params = {"overview": "full", "geometries": "geojson"}
        try:
            with httpx.Client(
                timeout=self.timeout_seconds,
                follow_redirects=True,
                headers={"User-Agent": "nomecontroles-api/0.1 (+https://github.com/josexs/nomecontroles)"},
            ) as client:
                with client.stream(
                    "GET", f"{self.base_url}/route/v1/driving/{coords}", params=params
                ) as resp:
                    resp.raise_for_status()
                    chunks = bytearray()
                    for chunk in resp.iter_bytes(chunk_size=64 * 1024):
                        chunks.extend(chunk)
                        if len(chunks) > self.max_bytes:
                            raise ValueError("Response too large")
                    payload = bytes(chunks)
        except ValueError:
            raise
        except Exception as exc:
            raise RuntimeError(f"Routing request failed: {type(exc).__name__}") from exc
        return self.parse(payload, waypoints=[[float(from_lon), float(from_lat)], [float(to_lon), float(to_lat)]])

    def parse(self, payload: bytes, *, waypoints: list[list[float]]) -> RoutePath:
        import json
        import math

        try:
            doc = json.loads(payload.decode("utf-8"))
        except Exception as exc:
            raise ValueError("Invalid routing response") from exc
        if not isinstance(doc, dict) or doc.get("code") != "Ok":
            raise ValueError(f"Routing failed: {doc.get('code') if isinstance(doc, dict) else 'invalid'}")
        routes = doc.get("routes")
        if not isinstance(routes, list) or not routes:
            raise ValueError("Routing returned no routes")
        first = routes[0]
        try:
            distance = float(first["distance"])
            duration = float(first["duration"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("Routing response missing distance/duration") from None
        if not (math.isfinite(distance) and math.isfinite(duration)) or distance <= 0 or duration <= 0:
            raise ValueError("Routing response has non-positive distance/duration")
        geometry = first.get("geometry") or {}
        coords = geometry.get("coordinates") if isinstance(geometry, dict) else None
        if not isinstance(coords, list) or len(coords) < 2:
            raise ValueError("Routing response has no usable geometry")
        clean: list[list[float]] = []
        for pt in coords:
            if not isinstance(pt, list) or len(pt) < 2:
                raise ValueError("Routing geometry has an invalid point")
            try:
                lon, lat = float(pt[0]), float(pt[1])
            except (TypeError, ValueError):
                raise ValueError("Routing geometry has a non-numeric point") from None
            if not _valid_coord(lon, lat):
                raise ValueError("Routing geometry out of range")
            clean.append([lon, lat])
        if len(clean) < 2:
            raise ValueError("Routing geometry too short")
        return RoutePath(
            distanceM=distance,
            durationS=duration,
            geometry=GeoJSONGeometry(type="LineString", coordinates=clean),
            waypoints=waypoints,
            source=self.source,
        )
