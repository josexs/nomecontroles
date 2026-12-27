from __future__ import annotations

import logging
import math
import re
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import httpx
from defusedxml import ElementTree as ET

from nomecontroles_api.domain.models import GeoJSONGeometry, SourceRef, TrafficPoint

logger = logging.getLogger(__name__)

SOURCE_NAME = "Ayuntamiento de Madrid (tráfico intensidad)"
SOURCE_KEY = "madrid_traffic_intensity"
SOURCE_URL = "https://datos.madrid.es/dataset/202087-0-trafico-intensidad"
DEFAULT_FEED_URL = "https://datos.madrid.es/egob/catalogo/202087-0-trafico-intensidad.xml"
MADRID_TZ = ZoneInfo("Europe/Madrid")

# Conservative sanity bounds for converted WGS84 coordinates (Madrid area).
_MADRID_LAT_MIN = 40.0
_MADRID_LAT_MAX = 40.9
_MADRID_LON_MIN = -4.2
_MADRID_LON_MAX = -3.2


def _txt(el: Optional[ET.Element], tag: str) -> Optional[str]:
    if el is None:
        return None
    found = el.find(tag)
    if found is None or found.text is None:
        return None
    value = found.text.strip()
    return value or None


def _int(value: Optional[str]) -> Optional[int]:
    if value is None:
        return None
    v = value.strip()
    if not v:
        return None
    try:
        if re.fullmatch(r"[+-]?\d+", v):
            return int(v)
        # tolerate decimal comma/point when value is integer-like
        if re.fullmatch(r"[+-]?\d+[\.,]0+", v):
            return int(v.split(",")[0].split(".")[0])
        return None
    except (TypeError, ValueError):
        return None


def _float(value: Optional[str]) -> Optional[float]:
    if value is None:
        return None
    v = value.strip().replace(",", ".")
    if not v:
        return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(n):
        return None
    return n


def _parse_feed_timestamp(value: Optional[str]) -> Optional[datetime]:
    """Parse feed timestamp (DD/MM/YYYY HH:MM:SS, local Madrid time) to UTC."""
    if not value:
        return None
    v = value.strip()
    for fmt in ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M"):
        try:
            local = datetime.strptime(v, fmt).replace(tzinfo=MADRID_TZ)
            return local.astimezone(timezone.utc)
        except (TypeError, ValueError):
            continue
    # last resort: ISO-ish
    try:
        dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=MADRID_TZ)
        return dt.astimezone(timezone.utc)
    except (TypeError, ValueError):
        return None


def _safe_id_part(value: str) -> str:
    safe = "".join(ch for ch in value.strip() if ch.isalnum() or ch in {"-", "_", "."})
    return safe or "unknown"


def _point_type(description: Optional[str]) -> str:
    if not description:
        return "unknown"
    m = re.match(r"^\s*\(([^)]+)\)", description)
    if not m:
        return "general"
    tag = m.group(1).strip().lower()
    mapping = {
        "aforos": "aforos",
        "bus": "bus",
        "tactico": "tactico",
        "táctico": "tactico",
        "micro": "micro",
    }
    return mapping.get(tag, "general")


def _direction(description: Optional[str]) -> Optional[str]:
    if not description:
        return None
    # common patterns: " N-S ", " S-N ", " E-O ", " O-E ", " NE-SO " etc.
    m = re.search(r"\b(N-S|S-N|E-O|O-E|NE-SO|SO-NE|NO-SE|SE-NO|NORTE-SUR|SUR-NORTE|ESTE-OESTE|OESTE-ESTE)\b", description.upper())
    if not m:
        return None
    return m.group(1)


def _valid_wgs84(lat: float, lon: float) -> bool:
    if not (math.isfinite(lat) and math.isfinite(lon)):
        return False
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return False
    # Madrid-area sanity bounds (reject impossible conversions/coords).
    return _MADRID_LAT_MIN <= lat <= _MADRID_LAT_MAX and _MADRID_LON_MIN <= lon <= _MADRID_LON_MAX


def utm_to_wgs84(easting: float, northing: float, *, crs: str = "EPSG:25830") -> tuple[float, float]:
    """Convert projected UTM coordinates to WGS84 (lat, lon).

    Supports EPSG:25830 (ETRS89 / UTM zone 30N), the Madrid standard CRS.
    The formula uses the GRS80/WGS84 ellipsoid (equivalent for ETRS89).
    Raises ValueError for unsupported CRS or out-of-range inputs.
    """
    crs_norm = crs.strip().upper()
    if crs_norm not in {"EPSG:25830", "25830", "ETRS89_UTM30", "ETRS89 / UTM ZONE 30N"}:
        raise ValueError(f"Unsupported source CRS: {crs}")
    if not (100000.0 <= easting <= 900000.0 and 0.0 <= northing <= 9500000.0):
        raise ValueError("UTM coordinates out of range")

    a = 6378137.0
    f = 1 / 298.257222101
    k0 = 0.9996
    e2 = 2 * f - f * f
    e2p = e2 / (1 - e2)
    x = easting - 500000.0
    y = northing
    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    j1 = 3 * e1 / 2 - 27 * e1 ** 3 / 32
    j2 = 21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32
    j3 = 151 * e1 ** 3 / 96
    j4 = 1097 * e1 ** 4 / 512
    fp = mu + j1 * math.sin(2 * mu) + j2 * math.sin(4 * mu) + j3 * math.sin(6 * mu) + j4 * math.sin(8 * mu)
    sinfp = math.sin(fp)
    cosfp = math.cos(fp)
    tanfp = math.tan(fp)
    c1 = e2p * cosfp * cosfp
    t1 = tanfp * tanfp
    r1 = a * (1 - e2) / (1 - e2 * sinfp * sinfp) ** 1.5
    n1 = a / math.sqrt(1 - e2 * sinfp * sinfp)
    d = x / (n1 * k0)
    q1 = n1 * tanfp / r1
    q2 = d * d / 2
    q3 = (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * e2p) * d ** 4 / 24
    q4 = (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * e2p - 3 * c1 * c1) * d ** 6 / 720
    lat = fp - q1 * (q2 - q3 + q4)
    q5 = d
    q6 = (1 + 2 * t1 + c1) * d ** 3 / 6
    q7 = (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * e2p + 24 * t1 * t1) * d ** 5 / 120
    lon = math.radians(-3.0) + (q5 - q6 + q7) / cosfp  # UTM zone 30N central meridian
    return (math.degrees(lat), math.degrees(lon))


class MadridTrafficAdapter:
    """Fetch and normalize Madrid municipal traffic intensity (PM) feed.

    Source: datos.madrid.es dataset 202087-0-trafico-intensidad (XML).
    The catalog URL redirects (same host) to the download endpoint, which in
    turn redirects to the final file host informo.madrid.es
    (/informo/tmadrid/pm.xml). Both exact hosts are allowlisted; every
    redirect hop is re-validated. The feed is a snapshot with a global
    fecha_hora and ~4900 <pm> points.
    Coordinates st_x/st_y are projected meters (configured CRS, default
    EPSG:25830 ETRS89/UTM30N) and are converted to WGS84 for geometry.
    """

    def __init__(
        self,
        url: str = DEFAULT_FEED_URL,
        timeout_seconds: float = 60.0,
        max_bytes: int = 10 * 1024 * 1024,
        source_crs: str = "EPSG:25830",
        min_records: int = 1,
    ):
        # Bounded timeout (Fase 23.1): reject zero/negative/<5s/>120s and
        # non-finite/non-numeric values so no caller can disable fetch timing.
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float)):
            raise ValueError("Madrid traffic timeout_seconds must be a number between 5 and 120")
        if not math.isfinite(float(timeout_seconds)) or not (5.0 <= float(timeout_seconds) <= 120.0):
            raise ValueError("Madrid traffic timeout_seconds must be between 5 and 120 seconds")
        self.url = url
        self.timeout_seconds = float(timeout_seconds)
        self.max_bytes = max_bytes
        self.source_crs = source_crs
        self.min_records = max(1, min_records)
        self.source = SourceRef(name=SOURCE_NAME, kind="official", url=SOURCE_URL)

    # Exact hosts only. datos.madrid.es serves the catalog/download redirects;
    # informo.madrid.es serves the final pm.xml file. Lookalike subdomains,
    # bare IPs (incl. private/loopback), and any other host are rejected.
    _ALLOWED_HOSTS = {"datos.madrid.es", "informo.madrid.es"}

    def _validate_fetch_url(self, url: str) -> str:
        parsed = urlparse(url)
        if parsed.scheme != "https":
            raise ValueError("Only https URLs are allowed")
        host = (parsed.hostname or "").lower().strip(".")
        if host not in self._ALLOWED_HOSTS:
            raise ValueError("URL host not allowed")
        if parsed.username or parsed.password:
            raise ValueError("URL credentials not allowed")
        if parsed.port not in (None, 443):
            raise ValueError("URL port not allowed")
        # Block obvious local/private hostnames; DNS resolution is not performed here.
        if host in {"localhost", "localhost.localdomain"} or host.endswith(".local") or host.endswith(".internal"):
            raise ValueError("URL host not allowed")
        return parsed.geturl()

    def _validate_redirect_target(self, current_url: str, location: str) -> str:
        # Resolve relative redirects and validate the final target.
        from urllib.parse import urljoin
        target = urljoin(current_url, location)
        return self._validate_fetch_url(target)

    def fetch_xml(self) -> bytes:
        url = self._validate_fetch_url(self.url)
        max_redirects = 3
        with httpx.Client(
            timeout=self.timeout_seconds,
            follow_redirects=False,
            headers={"User-Agent": "nomecontroles-api/0.1 (+https://github.com/josexs/nomecontroles)"},
        ) as client:
            for _ in range(max_redirects + 1):
                with client.stream("GET", url) as resp:
                    if resp.is_redirect:
                        location = resp.headers.get("location")
                        if not location:
                            raise ValueError("Redirect without location")
                        url = self._validate_redirect_target(url, location)
                        continue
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
        raise ValueError("Too many redirects")

    def parse(self, xml_bytes: bytes, *, observed_at: Optional[datetime] = None) -> list[TrafficPoint]:
        if not xml_bytes or not xml_bytes.strip():
            raise ValueError("Empty XML payload")
        try:
            root = ET.fromstring(xml_bytes)
        except Exception as exc:
            raise ValueError("Invalid XML") from exc

        observed_at = observed_at or datetime.now(timezone.utc)
        if observed_at.tzinfo is None:
            observed_at = observed_at.replace(tzinfo=timezone.utc)

        # Root can be <pms> (real feed) or another wrapper; tolerate.
        if root.tag.lower() not in {"pms", "pm"}:
            # Some variants may namespace-wrap; still look for pm children.
            pass
        feed_ts = _parse_feed_timestamp(_txt(root, "fecha_hora"))
        pm_nodes = root.findall(".//pm")
        if not pm_nodes:
            raise ValueError("Invalid XML: no traffic point records found")

        points: list[TrafficPoint] = []
        skipped = 0
        seen_ids: set[str] = set()
        for node in pm_nodes:
            try:
                point = self._normalize_pm(node, observed_at=observed_at, feed_timestamp=feed_ts)
            except ValueError:
                skipped += 1
                continue
            if point is None:
                skipped += 1
                continue
            if point.sourceId in seen_ids:
                skipped += 1
                continue
            seen_ids.add(point.sourceId)
            points.append(point)

        if not points:
            raise ValueError("Invalid XML: parse produced 0 traffic points")
        if len(points) < self.min_records:
            raise ValueError(
                f"Traffic catalog suspiciously small: {len(points)} valid points < min_records={self.min_records}"
            )
        if skipped:
            logger.warning("Madrid traffic parse skipped %s record(s)", skipped)
        return points

    def fetch_and_parse(self, *, observed_at: Optional[datetime] = None) -> list[TrafficPoint]:
        return self.parse(self.fetch_xml(), observed_at=observed_at)

    def _normalize_pm(self, node: ET.Element, *, observed_at: datetime, feed_timestamp: Optional[datetime]) -> Optional[TrafficPoint]:
        idelem = _txt(node, "idelem")
        if not idelem:
            return None
        source_id = _safe_id_part(idelem)
        if not source_id or source_id == "unknown":
            return None

        descripcion = _txt(node, "descripcion") or ""
        name = " ".join(descripcion.split()).strip() or f"PM {source_id}"

        intensity = _int(_txt(node, "intensidad"))
        occupancy = _float(_txt(node, "ocupacion"))
        load = _int(_txt(node, "carga"))
        service_level = _int(_txt(node, "nivelServicio"))
        saturation = _int(_txt(node, "intensidadSat"))

        # Validate numeric ranges when present (do not coerce invalid to zero).
        if intensity is not None and intensity < 0:
            return None
        if occupancy is not None and not (0.0 <= occupancy <= 100.0):
            # occupancy is normally percentage; reject impossible values
            return None
        if load is not None and not (0 <= load <= 200):
            # carga normally 0-100 but allow small headroom; reject clearly impossible
            return None
        if service_level is not None and not (0 <= service_level <= 10):
            return None
        if saturation is not None and saturation < 0:
            return None

        error_raw = (_txt(node, "error") or "").strip().upper()
        has_error = error_raw == "S"
        if error_raw not in {"S", "N", ""}:
            # unknown marker -> treat as unreliable rather than inventing
            has_error = True
        reliability = "unreliable" if has_error else ("reliable" if error_raw == "N" else "unknown")

        subarea = _txt(node, "subarea")
        access_id = _txt(node, "accesoAsociado")
        if access_id == "0":
            access_id_norm: Optional[str] = None
        else:
            access_id_norm = access_id

        st_x = _float(_txt(node, "st_x"))
        st_y = _float(_txt(node, "st_y"))
        if st_x is None or st_y is None:
            return None
        try:
            lat, lon = utm_to_wgs84(st_x, st_y, crs=self.source_crs)
        except ValueError:
            return None
        if not _valid_wgs84(lat, lon):
            return None

        point_type = _point_type(descripcion)
        direction = _direction(descripcion)

        return TrafficPoint(
            id=f"madrid_pm:{source_id}",
            sourceId=source_id,
            name=name,
            roadLabel=name,
            direction=direction,
            pointType=point_type,
            intensity=intensity,
            occupancy=occupancy,
            load=load,
            serviceLevel=service_level,
            saturationIntensity=saturation,
            error=has_error,
            reliability=reliability,
            subarea=subarea,
            accessId=access_id_norm,
            originalX=st_x,
            originalY=st_y,
            geometry=GeoJSONGeometry(type="Point", coordinates=[lon, lat]),
            source=self.source,
            observedAt=observed_at,
            feedTimestamp=feed_timestamp,
            freshness="live",
            raw={
                "idelem": source_id,
                "descripcion": descripcion,
                "accesoAsociado": access_id,
                "error": error_raw or None,
                "subarea": subarea,
                "st_x": st_x,
                "st_y": st_y,
            },
        )
