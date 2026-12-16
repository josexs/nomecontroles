from __future__ import annotations

import logging
import math
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse

import httpx
from defusedxml import ElementTree as ET

from nomecontroles_api.domain.models import GeoJSONGeometry, SourceRef, SpeedControl

logger = logging.getLogger(__name__)

# DATEX2 v1.0 namespace used by the DGT PredefinedLocationsPublication feed.
NS = {
    "d": "http://datex2.eu/schema/1_0/1_0",
    "xsi": "http://www.w3.org/2001/XMLSchema-instance",
}

SOURCE_NAME = "DGT (NAP DATEX2 radares fijos y tramos)"
SOURCE_KEY = "dgt_radars_v1"
SOURCE_URL = "https://nap.dgt.es/en/dataset/radares-fijos-dgt"

#: Device-set names published by the feed, mapped to our device kind.
SET_KIND = {
    "CabinasCinemometro": "fixed",
    "CinemometrosVelocidadMedia": "section",
}

#: INE province codes (official) to display names. The feed only carries the
#: numeric identifier; this static table is a code list, not invented data.
PROVINCE_INE: dict[str, str] = {
    "01": "Álava",
    "02": "Albacete",
    "03": "Alicante",
    "04": "Almería",
    "05": "Ávila",
    "06": "Badajoz",
    "07": "Balears",
    "08": "Barcelona",
    "09": "Burgos",
    "10": "Cáceres",
    "11": "Cádiz",
    "12": "Castellón",
    "13": "Ciudad Real",
    "14": "Córdoba",
    "15": "A Coruña",
    "16": "Cuenca",
    "17": "Girona",
    "18": "Granada",
    "19": "Guadalajara",
    "20": "Gipuzkoa",
    "21": "Huelva",
    "22": "Huesca",
    "23": "Jaén",
    "24": "León",
    "25": "Lleida",
    "26": "La Rioja",
    "27": "Lugo",
    "28": "Madrid",
    "29": "Málaga",
    "30": "Murcia",
    "31": "Navarra",
    "32": "Ourense",
    "33": "Asturias",
    "34": "Palencia",
    "35": "Las Palmas",
    "36": "Pontevedra",
    "37": "Salamanca",
    "38": "Santa Cruz de Tenerife",
    "39": "Cantabria",
    "40": "Segovia",
    "41": "Sevilla",
    "42": "Soria",
    "43": "Tarragona",
    "44": "Teruel",
    "45": "Toledo",
    "46": "Valencia",
    "47": "Valladolid",
    "48": "Bizkaia",
    "49": "Zamora",
    "50": "Zaragoza",
    "51": "Ceuta",
    "52": "Melilla",
}


def _txt(el: Optional[ET.Element], path: str) -> Optional[str]:
    if el is None:
        return None
    found = el.find(path, NS)
    if found is None or found.text is None:
        return None
    value = found.text.strip()
    return value or None


def _float(value: Optional[str]) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value.replace(",", "."))
    except (TypeError, ValueError):
        return None


def _parse_dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except (TypeError, ValueError):
        return None


def _safe_id_part(value: str) -> str:
    return "".join(ch for ch in value if ch.isalnum() or ch in {"-", "_", ":"}).strip() or "unknown"


def _valid_point(lat: Optional[float], lon: Optional[float]) -> bool:
    if lat is None or lon is None:
        return False
    if not (isinstance(lat, float) and isinstance(lon, float)):
        return False
    if not (math.isfinite(lat) and math.isfinite(lon)):
        return False
    return -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0


def _link_road(point_el: Optional[ET.Element]) -> Optional[str]:
    """Road code from the TPEG linkName descriptor (e.g. ``A-2``)."""
    if point_el is None:
        return None
    for name_el in point_el.findall("d:name", NS):
        if _txt(name_el, "d:tpegDescriptorType") == "linkName":
            road = _txt(name_el, "d:descriptor/d:value")
            if road:
                return road
    return None


def _point_coords(point_el: Optional[ET.Element]) -> tuple[Optional[float], Optional[float]]:
    lat = _float(_txt(point_el, "d:pointCoordinates/d:latitude"))
    lon = _float(_txt(point_el, "d:pointCoordinates/d:longitude"))
    return lat, lon


class DGTRadarAdapter:
    """Fetch and normalize the DGT DATEX2 v1.0 published speed-control catalog.

    Download hardening mirrors the camera adapter: the HTTP body is read in
    bounded chunks and rejected as soon as it exceeds ``max_bytes`` (feed is
    ~2 MB, cap 15 MB default). Parsing is whole-document via defusedxml.

    Integrity notes (surfaced to the UI, never hidden):
    - ``fixed`` records are *published cabins*, not proof of an installed or
      active radar. The feed carries no operational status and no speed limit.
    - ``referencePointDistance`` is in meters; kilometre points are meters/1000.
    - Only the numeric INE province identifier is mapped (static code table);
      records with an unmapped/missing code keep ``province=None`` instead of
      an invented name.
    - Unknown device sets or records without road + valid geometry are
      skipped (counted, logged) rather than fabricated.
    """

    def __init__(self, url: str, timeout_seconds: float = 20.0, max_bytes: int = 15 * 1024 * 1024):
        self.url = url
        self.timeout_seconds = timeout_seconds
        self.max_bytes = max_bytes
        self.source = SourceRef(name=SOURCE_NAME, kind="official", url=SOURCE_URL)

    def fetch_xml(self) -> bytes:
        parsed = urlparse(self.url)
        if parsed.scheme not in {"http", "https"}:
            raise ValueError("Only http/https URLs are allowed")
        with httpx.Client(
            timeout=self.timeout_seconds,
            follow_redirects=True,
            headers={"User-Agent": "nomecontroles-api/0.1 (+https://github.com/josexs/nomecontroles)"},
        ) as client:
            with client.stream("GET", self.url) as resp:
                resp.raise_for_status()
                content_length = resp.headers.get("content-length")
                if content_length and str(content_length).strip().isdigit():
                    if int(content_length) > self.max_bytes:
                        raise ValueError(f"Feed too large: {content_length} bytes > {self.max_bytes}")
                chunks = bytearray()
                for chunk in resp.iter_bytes(chunk_size=64 * 1024):
                    chunks.extend(chunk)
                    if len(chunks) > self.max_bytes:
                        raise ValueError(f"Feed too large: exceeds {self.max_bytes} bytes")
                return bytes(chunks)

    def parse(self, xml_bytes: bytes, *, observed_at: Optional[datetime] = None) -> list[SpeedControl]:
        try:
            root = ET.fromstring(xml_bytes)
        except Exception as exc:
            raise ValueError("Invalid XML") from exc

        observed_at = observed_at or datetime.now(timezone.utc)
        feed_time = _parse_dt(_txt(root, ".//d:payloadPublication/d:publicationTime"))

        sets = root.findall(".//d:predefinedLocationSet", NS)
        if not sets:
            raise ValueError("Invalid XML: no predefined location sets found")

        controls: list[SpeedControl] = []
        skipped = 0
        seen_ids: set[str] = set()
        for loc_set in sets:
            set_name = _txt(loc_set, "d:predefinedLocationSetName/d:value")
            kind = SET_KIND.get(set_name or "")
            if kind is None:
                skipped += len(loc_set.findall("d:predefinedLocation", NS))
                logger.warning("Radar parse skipped unknown device set: %s", set_name)
                continue
            for loc in loc_set.findall("d:predefinedLocation", NS):
                try:
                    ctl = self._normalize_location(loc, kind=kind, observed_at=observed_at, feed_time=feed_time)
                except ValueError:
                    skipped += 1
                    continue
                if ctl is None:
                    skipped += 1
                    continue
                if ctl.sourceId in seen_ids:
                    skipped += 1
                    continue
                seen_ids.add(ctl.sourceId)
                controls.append(ctl)

        if not controls:
            raise ValueError("Invalid XML: parse produced 0 speed controls")
        if skipped:
            logger.warning("Radar parse skipped %s location record(s)", skipped)
        return controls

    def fetch_and_parse(self, *, observed_at: Optional[datetime] = None) -> list[SpeedControl]:
        return self.parse(self.fetch_xml(), observed_at=observed_at)

    def _normalize_location(
        self, loc: ET.Element, *, kind: str, observed_at: datetime, feed_time: Optional[datetime]
    ) -> Optional[SpeedControl]:
        source_id = (loc.attrib.get("id") or "").strip()
        if not source_id:
            return None
        code = _txt(loc, "d:predefinedLocationName/d:value") or source_id
        inner = loc.find("d:predefinedLocation", NS)
        if inner is None:
            raise ValueError("Missing inner predefinedLocation")

        if kind == "fixed":
            return self._normalize_fixed(
                source_id, code, inner, observed_at=observed_at, feed_time=feed_time
            )
        return self._normalize_section(
            source_id, code, inner, observed_at=observed_at, feed_time=feed_time
        )

    def _reference_point(self, parent: Optional[ET.Element]) -> Optional[ET.Element]:
        if parent is None:
            return None
        return parent.find("d:referencePoint", NS)

    def _road_from(self, ref: Optional[ET.Element], fallback: Optional[str]) -> Optional[str]:
        road = _txt(ref, "d:roadNumber") or _txt(ref, "d:roadName/d:value")
        return road or fallback

    def _province_from(self, ref: Optional[ET.Element]) -> tuple[Optional[str], Optional[str]]:
        ine = _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:provinceINEIdentifier")
        if ine:
            ine = ine.strip().zfill(2)
            name = PROVINCE_INE.get(ine)
            if name:
                return name, ine
            return None, ine
        return None, None

    def _direction_from(self, ref: Optional[ET.Element]) -> Optional[str]:
        named = _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:directionNamed")
        if named:
            return f"sentido {named.title()}"
        return _txt(ref, "d:directionRelative")

    def _normalize_fixed(
        self, source_id: str, code: str, inner: ET.Element, *, observed_at: datetime, feed_time: Optional[datetime]
    ) -> Optional[SpeedControl]:
        point = inner.find("d:tpegpointLocation/d:point", NS)
        lat, lon = _point_coords(point)
        if not _valid_point(lat, lon):
            raise ValueError("Invalid coordinates")
        ref = self._reference_point(inner)
        road = self._road_from(ref, _link_road(point))
        if not road:
            raise ValueError("Missing road")
        km_m = _float(_txt(ref, "d:referencePointDistance"))
        km = km_m / 1000.0 if km_m is not None else None
        province, ine = self._province_from(ref)
        direction = self._direction_from(ref)
        assert lat is not None and lon is not None
        name = f"{road} · km {km:.1f}".replace(".", ",") if km is not None else f"{road} · {code}"
        return SpeedControl(
            id=f"dgrad:{_safe_id_part(source_id)}",
            sourceId=source_id,
            kind="fixed",
            name=name,
            road=road,
            kilometerPoint=km,
            province=province,
            provinceIne=ine,
            direction=direction,
            geometry=GeoJSONGeometry(type="Point", coordinates=[lon, lat]),
            source=self.source,
            observedAt=observed_at,
            feedPublicationTime=feed_time,
            freshness="unavailable",
            raw={
                "deviceSet": "CabinasCinemometro",
                "code": code,
                "directionRelative": _txt(ref, "d:directionRelative"),
                "directionNamed": _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:directionNamed"),
                "roadIdentifier": _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:roadIdentifier"),
                "provinceIne": ine,
                "singularity": _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:singularity"),
                "feedPublicationTime": feed_time.isoformat() if feed_time else None,
            },
        )

    def _normalize_section(
        self, source_id: str, code: str, inner: ET.Element, *, observed_at: datetime, feed_time: Optional[datetime]
    ) -> Optional[SpeedControl]:
        linear = inner.find("d:tpeglinearLocation", NS)
        from_pt = linear.find("d:from", NS) if linear is not None else None
        to_pt = linear.find("d:to", NS) if linear is not None else None
        from_lat, from_lon = _point_coords(from_pt)
        to_lat, to_lon = _point_coords(to_pt)
        if not _valid_point(from_lat, from_lon) or not _valid_point(to_lat, to_lon):
            raise ValueError("Invalid section coordinates")

        primary = inner.find("d:referencePointLinear/d:referencePointPrimaryLocation/d:referencePoint", NS)
        secondary = inner.find("d:referencePointLinear/d:referencePointSecondaryLocation/d:referencePoint", NS)
        ref = primary if primary is not None else secondary
        road = self._road_from(ref, _link_road(from_pt) or _link_road(to_pt))
        if not road:
            raise ValueError("Missing road")
        km_start_m = _float(_txt(primary, "d:referencePointDistance"))
        km_end_m = _float(_txt(secondary, "d:referencePointDistance"))
        km_start = km_start_m / 1000.0 if km_start_m is not None else None
        km_end = km_end_m / 1000.0 if km_end_m is not None else None
        province, ine = self._province_from(ref)
        direction = self._direction_from(ref)
        assert from_lat is not None and from_lon is not None and to_lat is not None and to_lon is not None
        if km_start is not None and km_end is not None:
            name = (
                f"{road} · tramo km {_fmt_km(km_start)}–{_fmt_km(km_end)}"
            )
        else:
            name = f"{road} · tramo controlado ({code})"
        return SpeedControl(
            id=f"dgrad:{_safe_id_part(source_id)}",
            sourceId=source_id,
            kind="section",
            name=name,
            road=road,
            kilometerPoint=km_start,
            kilometerPointEnd=km_end,
            province=province,
            provinceIne=ine,
            direction=direction,
            geometry=GeoJSONGeometry(
                type="LineString", coordinates=[[from_lon, from_lat], [to_lon, to_lat]]
            ),
            source=self.source,
            observedAt=observed_at,
            feedPublicationTime=feed_time,
            freshness="unavailable",
            raw={
                "deviceSet": "CinemometrosVelocidadMedia",
                "code": code,
                "directionRelative": _txt(ref, "d:directionRelative"),
                "directionNamed": _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:directionNamed"),
                "roadIdentifier": _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:roadIdentifier"),
                "provinceIne": ine,
                "singularity": _txt(ref, "d:referencePointExtension/d:ExtendedReferencePoint/d:singularity"),
                "feedPublicationTime": feed_time.isoformat() if feed_time else None,
            },
        )


def _fmt_km(km: float) -> str:
    return f"{km:.1f}".replace(".", ",")
