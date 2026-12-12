from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse

import httpx
from defusedxml import ElementTree as ET

from nomecontroles_api.domain.models import Camera, GeoJSONGeometry, SourceRef

logger = logging.getLogger(__name__)

# DATEX2 namespaces used by the DGT DevicePublication (DevicePublication profile).
NS = {
    "d2": "http://levelC/schema/3/d2Payload",
    "com": "http://levelC/schema/3/common",
    "loc": "http://levelC/schema/3/locationReferencing",
    "lse": "http://levelC/schema/3/locationReferencingSpanishExtension",
    "fse": "http://levelC/schema/3/faultAndStatusSpanishExtension",
    "fns": "http://levelC/schema/3/faultAndStatus",
    "xsi": "http://www.w3.org/2001/XMLSchema-instance",
}

SOURCE_NAME = "DGT (NAP DATEX2 v3.7 cameras)"
SOURCE_KEY = "dgt_cameras_v37"
SOURCE_URL = "https://nap.dgt.es/en/dataset/camaras-dgt-datex2-v3-7"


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


#: The only host whose images may be hotlinked (feed-verified DGT host).
DGT_IMAGE_HOST = "etraffic.dgt.es"


def _image_url(value: Optional[str]) -> Optional[str]:
    """Keep a feed image URL only if it points at the verified DGT host.

    Only ``https://etraffic.dgt.es/...`` (no credentials, no explicit port)
    is accepted. Anything else (missing, malformed, wrong scheme, external
    domain, unauthorized subdomain, credentials, explicit port) is dropped
    to ``None`` without discarding the device: the frontend must never turn
    arbitrary feed data into an image source.
    """
    if not value:
        return None
    candidate = value.strip()
    if not candidate or any(ch.isspace() for ch in candidate):
        return None
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None
    if parsed.scheme != "https":
        return None
    if (parsed.hostname or "") != DGT_IMAGE_HOST:
        return None
    if parsed.username or parsed.password:
        return None
    try:
        if parsed.port is not None:
            return None
    except ValueError:
        return None
    return candidate


def _valid_point(lat: Optional[float], lon: Optional[float]) -> bool:
    if lat is None or lon is None:
        return False
    if not (isinstance(lat, float) and isinstance(lon, float)):
        return False
    import math

    if not (math.isfinite(lat) and math.isfinite(lon)):
        return False
    return -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0


class DGTCameraAdapter:
    """Fetch and normalize the DGT DATEX2 v3.7 camera catalog.

    Download hardening: the HTTP body is read in bounded chunks and rejected
    as soon as it exceeds ``max_bytes`` (no unbounded buffering). Parsing
    itself is whole-document (``ET.fromstring`` on the bounded buffer, via
    defusedxml): this is NOT incremental/streaming XML parsing, which is
    unnecessary at these sizes (feed ~4 MB, cap 15 MB default).

    The feed's ``fse:deviceUrl`` is kept as plain ``imageUrl`` metadata
    (validated http/https only). The adapter never downloads, stores,
    proxies or re-encodes images: the browser fetches them directly from
    DGT (see docs/DATA-SOURCES.md).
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

    def parse(self, xml_bytes: bytes, *, observed_at: Optional[datetime] = None) -> list[Camera]:
        try:
            root = ET.fromstring(xml_bytes)
        except Exception as exc:
            raise ValueError("Invalid XML") from exc

        observed_at = observed_at or datetime.now(timezone.utc)
        devices = root.findall(".//fns:device", NS)
        if not devices:
            # A device catalog without devices is suspicious (schema drift?).
            raise ValueError("Invalid XML: no device records found")

        cameras: list[Camera] = []
        skipped = 0
        seen_ids: set[str] = set()
        for dev in devices:
            try:
                cam = self._normalize_device(dev, observed_at=observed_at)
            except ValueError:
                skipped += 1
                continue
            if cam is None:
                skipped += 1
                continue
            if cam.sourceId in seen_ids:
                skipped += 1
                continue
            seen_ids.add(cam.sourceId)
            cameras.append(cam)

        if not cameras:
            raise ValueError("Invalid XML: parse produced 0 cameras")
        if skipped:
            logger.warning("Camera parse skipped %s device record(s)", skipped)
        return cameras

    def fetch_and_parse(self, *, observed_at: Optional[datetime] = None) -> list[Camera]:
        return self.parse(self.fetch_xml(), observed_at=observed_at)

    def _normalize_device(self, dev: ET.Element, *, observed_at: datetime) -> Optional[Camera]:
        device_type = _txt(dev, "fns:typeOfDevice")
        if device_type != "camera":
            return None
        device_id = (dev.attrib.get("id") or "").strip()
        if not device_id:
            return None

        last_update = _parse_dt(_txt(dev, "fns:lastUpdateOfDeviceInformation"))

        road = _txt(dev, "fns:pointLocation/loc:supplementaryPositionalDescription/loc:roadInformation/loc:roadName")
        if not road:
            return None
        destination = _txt(dev, "fns:pointLocation/loc:supplementaryPositionalDescription/loc:roadInformation/loc:roadDestination")
        lat = _float(_txt(dev, "fns:pointLocation/loc:tpegPointLocation/loc:point/loc:pointCoordinates/loc:latitude"))
        lon = _float(_txt(dev, "fns:pointLocation/loc:tpegPointLocation/loc:point/loc:pointCoordinates/loc:longitude"))
        if not _valid_point(lat, lon):
            raise ValueError("Invalid coordinates")

        km = _float(
            _txt(
                dev,
                "fns:pointLocation/loc:tpegPointLocation/loc:point/loc:_tpegNonJunctionPointExtension/"
                "loc:extendedTpegNonJunctionPoint/lse:kilometerPoint",
            )
        )
        province = _txt(
            dev,
            "fns:pointLocation/loc:tpegPointLocation/loc:point/loc:_tpegNonJunctionPointExtension/"
            "loc:extendedTpegNonJunctionPoint/lse:province",
        )
        direction = _txt(
            dev,
            "fns:pointLocation/loc:tpegPointLocation/loc:_tpegSimplePointExtension/"
            "loc:extendedTpegSimplePoint/lse:tpegDirectionRoad",
        ) or _txt(dev, "fns:pointLocation/loc:tpegPointLocation/loc:tpegDirection")

        safe_id = _safe_id_part(device_id)
        name = road if not destination else f"{road} · {destination}"
        image_url = _image_url(_txt(dev, "fse:deviceUrl"))

        return Camera(
            id=f"dgtcam:{safe_id}",
            sourceId=device_id,
            name=name,
            road=road,
            roadDestination=destination,
            kilometerPoint=km,
            province=province,
            direction=direction,
            status="unknown",
            geometry=GeoJSONGeometry(type="Point", coordinates=[lon, lat]),
            source=self.source,
            observedAt=observed_at,
            lastUpdateAt=last_update,
            imageUrl=image_url,
            freshness="unavailable",
            raw={"deviceVersion": dev.attrib.get("version")},
        )
