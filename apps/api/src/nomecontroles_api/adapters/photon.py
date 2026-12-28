from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Optional
from urllib.parse import urlparse

import httpx

from nomecontroles_api.domain.models import Place, SourceRef

logger = logging.getLogger(__name__)

SOURCE_NAME = "Photon (Komoot) geocoder"
SOURCE_URL = "https://photon.komoot.io/"

#: Bias boxes: peninsular Spain + Balearics, and the Canary Islands.
#: One rectangle cannot cover both without swallowing the western
#: Mediterranean and northwest Africa, so both boxes are queried and merged.
IBERIA_BALEARES_BBOX = (-9.5, 35.5, 4.5, 44.0)
CANARIAS_BBOX = (-18.5, 27.5, -13.0, 29.6)
SPAIN_BBOXES = (IBERIA_BALEARES_BBOX, CANARIAS_BBOX)
BBOX_ZONE_NAMES = {
    IBERIA_BALEARES_BBOX: "peninsula_baleares",
    CANARIAS_BBOX: "canarias",
}


@dataclass
class GeocodeSearchResult:
    places: list[Place]
    coverage: str  # "complete" | "partial"
    failed_zones: list[str] = field(default_factory=list)


def _place_id(props: dict) -> Optional[str]:
    osm_type = props.get("osm_type")
    osm_id = props.get("osm_id")
    if osm_type and osm_id is not None:
        return f"osm:{osm_type}:{osm_id}"
    name = props.get("name") or ""
    lat = props.get("lat", props.get("y", ""))
    lon = props.get("lon", props.get("x", ""))
    if name:
        return f"photon:{name}:{lat},{lon}"
    return None


def _display_name(props: dict) -> tuple[str, str]:
    name = str(props.get("name") or "").strip()
    parts = [props.get("city"), props.get("county"), props.get("state"), props.get("country")]
    detail = ", ".join(str(p) for p in parts if p)
    return name, detail


def _kind(props: dict) -> str:
    key = str(props.get("osm_key") or "")
    value = str(props.get("osm_value") or "")
    if key in {"place", "boundary"} and value in {"city", "town", "village", "administrative"}:
        return "locality"
    if key == "highway":
        return "road"
    if key in {"place", "boundary"}:
        return "area"
    return "place"


class PhotonGeocoder:
    """Keyless Photon geocoder (locality search with Spain bias).

    Two bias boxes (peninsula + Balearics, Canary Islands) are queried and
    merged: a single rectangle covering both would swallow the western
    Mediterranean and northwest Africa. HTTP hardening mirrors the DGT
    adapters: bounded body, timeout, explicit User-Agent. No key, no
    account, no personal data sent beyond the query text itself. Not an
    SLA-backed production dependency (see docs); usable for low-volume/dev
    routing lookups with documented limits.
    """

    def __init__(
        self,
        base_url: str = "https://photon.komoot.io",
        timeout_seconds: float = 10.0,
        max_bytes: int = 1 * 1024 * 1024,
    ):
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.max_bytes = max_bytes
        self.source = SourceRef(name=SOURCE_NAME, kind="demo", url=SOURCE_URL)

    def search(self, query: str, *, limit: int = 5) -> GeocodeSearchResult:
        q = (query or "").strip()
        if not q:
            raise ValueError("Empty query")
        if len(q) > 200:
            raise ValueError("Query too long")
        limit = max(1, min(int(limit), 10))
        parsed = urlparse(self.base_url)
        if parsed.scheme not in {"http", "https"}:
            raise ValueError("Only http/https URLs are allowed")
        seen_ids: set[str] = set()
        merged: list[Place] = []
        failed_zones: list[str] = []
        succeeded = 0
        for bbox in SPAIN_BBOXES:
            zone = BBOX_ZONE_NAMES.get(bbox, "unknown")
            try:
                payload = self._fetch_box(q, limit, bbox)
            except Exception as exc:
                logger.warning("Geocoder bbox failed zone=%s error_type=%s", zone, type(exc).__name__)
                failed_zones.append(zone)
                continue
            succeeded += 1
            # Both boxes are always queried: stopping at the first box's
            # quota would hide the other territory (e.g. Canarian cities
            # behind peninsular homonyms). Merge, dedupe, then cut.
            for place in self.parse(payload):
                if place.id in seen_ids:
                    continue
                seen_ids.add(place.id)
                merged.append(place)
        if failed_zones and succeeded == 0:
            # No zone returned a usable response: fail clearly.
            raise RuntimeError(f"Geocoder request failed: {','.join(failed_zones)}")
        coverage = "partial" if failed_zones else "complete"
        if failed_zones:
            logger.warning(
                "Geocoder partial coverage failed_zones=%s returned=%s",
                ",".join(failed_zones), len(merged),
            )
        return GeocodeSearchResult(places=merged[:limit], coverage=coverage, failed_zones=failed_zones)

    def _fetch_box(self, q: str, limit: int, bbox: tuple[float, float, float, float]) -> bytes:
        params = {
            "q": q,
            "limit": str(limit),
            "bbox": ",".join(str(v) for v in bbox),
        }
        try:
            with httpx.Client(
                timeout=self.timeout_seconds,
                follow_redirects=True,
                headers={"User-Agent": "nomecontroles-api/0.1 (+https://github.com/josexs/nomecontroles)"},
            ) as client:
                with client.stream("GET", f"{self.base_url}/api/", params=params) as resp:
                    resp.raise_for_status()
                    chunks = bytearray()
                    for chunk in resp.iter_bytes(chunk_size=32 * 1024):
                        chunks.extend(chunk)
                        if len(chunks) > self.max_bytes:
                            raise ValueError("Response too large")
                    return bytes(chunks)
        except ValueError:
            raise
        except Exception as exc:
            raise RuntimeError(f"Geocoder request failed: {type(exc).__name__}") from exc

    def parse(self, payload: bytes) -> list[Place]:
        import json

        try:
            doc = json.loads(payload.decode("utf-8"))
        except Exception as exc:
            raise ValueError("Invalid geocoder response") from exc
        features = doc.get("features") if isinstance(doc, dict) else None
        if not isinstance(features, list):
            raise ValueError("Invalid geocoder response")
        places: list[Place] = []
        seen: set[str] = set()
        for feature in features:
            try:
                place = self._normalize_feature(feature)
            except ValueError:
                continue
            if place is None or place.id in seen:
                continue
            seen.add(place.id)
            places.append(place)
        return places

    def _normalize_feature(self, feature: dict) -> Optional[Place]:
        if not isinstance(feature, dict):
            raise ValueError("Invalid feature")
        geometry = feature.get("geometry") or {}
        coords = geometry.get("coordinates") if isinstance(geometry, dict) else None
        props = feature.get("properties") if isinstance(feature, dict) else None
        if not isinstance(props, dict) or not isinstance(coords, list) or len(coords) < 2:
            raise ValueError("Invalid feature shape")
        try:
            lon = float(coords[0])
            lat = float(coords[1])
        except (TypeError, ValueError):
            raise ValueError("Invalid coordinates") from None
        if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
            raise ValueError("Coordinates out of range")
        name, detail = _display_name(props)
        if not name:
            raise ValueError("Unnamed place")
        place_id = _place_id(props)
        if not place_id:
            raise ValueError("Unidentifiable place")
        return Place(
            id=place_id,
            name=name,
            detail=detail,
            lat=lat,
            lon=lon,
            kind=_kind(props),
            source=self.source,
        )
