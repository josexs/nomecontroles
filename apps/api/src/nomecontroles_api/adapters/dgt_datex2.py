from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import urlparse

import httpx
from defusedxml import ElementTree as ET

from nomecontroles_api.domain.models import Incident, KNOWN_INCIDENT_SUBTYPES, SourceRef

logger = logging.getLogger(__name__)

NS = {
    "d2": "http://levelC/schema/3/d2Payload",
    "com": "http://levelC/schema/3/common",
    "sit": "http://levelC/schema/3/situation",
    "loc": "http://levelC/schema/3/locationReferencing",
    "lse": "http://levelC/schema/3/locationReferencingSpanishExtension",
    "xsi": "http://www.w3.org/2001/XMLSchema-instance",
}

SOURCE_NAME = "DGT (NAP DATEX2 v3.7 incidents)"
SOURCE_KEY = "dgt_incidents_v37"
SOURCE_URL = "https://nap.dgt.es/en/dataset/incidencias-dgt-datex2-v3-7"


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
        return float(value)
    except (TypeError, ValueError):
        return None


def _parse_dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        # Python 3.11+ handles +01:00 offsets fine
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            # Assume UTC if no tz (should not happen in DGT feed)
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _xsi_type(el: ET.Element) -> str:
    return el.attrib.get(f"{{{NS['xsi']}}}type", "")


def _normalize_road(value: Optional[str]) -> str:
    if not value:
        return "UNKNOWN"
    return " ".join(value.strip().upper().split())


def _normalize_direction(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    v = value.strip().lower()
    mapping = {
        "positive": "positive",
        "negative": "negative",
        "both": "both",
        "unknown": "unknown",
    }
    return mapping.get(v, value.strip())


def _map_severity(raw: Optional[str]) -> str:
    if not raw:
        return "unknown"
    v = raw.strip().lower()
    if v in {"highest", "high"}:
        return "critical"
    if v in {"medium"}:
        return "moderate"
    if v in {"low"}:
        return "minor"
    if v in {"lowest"}:
        return "info"
    return "unknown"


def _map_status(validity_status: Optional[str]) -> str:
    if not validity_status:
        return "unknown"
    v = validity_status.strip().lower()
    if v == "active":
        return "active"
    if v in {"suspended"}:
        return "scheduled"
    if v in {"definedbyvaliditytimespec"}:
        return "active"
    return "unknown"


# --- HU-011: deterministic subtype normalization (DGT DATEX2 v3.7) ---
# Catalog is imported from domain.models (single source of truth, P3-1).

_ROAD_CLOSURE_MGMT = {"roadclosed", "carriagewayclosures"}
_LANE_CLOSURE_MGMT = {"laneclosures"}
_ALTERNATING_MGMT = {"singlealternatelinetraffic"}
_LANE_RESTRICTION_MGMT = {
    "narrowlanes",
    "lanesdeviated",
    "donotusespecifiedlanesorcarriageways",
    "useofspecifiedlanesorcarriagewaysallowed",
}
_TRAFFIC_RESTRICTION_MGMT = {"weightrestrictioninoperation", "intermittentshorttermclosures"}
# Only values explicitly validated by HU-011 Fase 2 evidence.
_SPEED_RESTRICTION_MGMT = {"speedrestrictioninoperation"}
_ROADWORKS_MAINTENANCE_TYPES = {"roadworks"}

_WEATHER_ENV_TYPES = {"snowfall", "frost", "fog", "rain", "strongwinds", "hail", "ice", "blackice", "crosswinds"}
_OBSTRUCTION_DETAILED_KEYS = {
    "obstructiontype",
    "vehicleobstructiontype",
    "infrastructuredamagetype",
    "environmentalobstructiontype",
}
_ACCIDENT_DETAILED_KEYS = {"accidenttype"}


def _norm_token(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    v = value.strip()
    return v.lower() if v else None


def _collect_management_types(record: ET.Element) -> tuple[Optional[str], Optional[str]]:
    """Return (roadOrCarriagewayOrLaneManagementType, speedManagementType) raw values.

    Uses the first non-empty match for each. Values are preserved as-is in raw;
    normalization compares case-insensitively.
    """
    road_lane = None
    for el in record.findall(".//sit:roadOrCarriagewayOrLaneManagementType", NS):
        if el.text and el.text.strip():
            road_lane = el.text.strip()
            break
    speed = None
    for el in record.findall(".//sit:speedManagementType", NS):
        if el.text and el.text.strip():
            speed = el.text.strip()
            break
    return road_lane, speed


def _detailed_values_lower(detailed: dict[str, Optional[str]]) -> dict[str, str]:
    return {
        k.lower(): (v.strip().lower())
        for k, v in detailed.items()
        if isinstance(v, str) and v.strip()
    }


def normalize_incident_subtype(
    *,
    record_type: Optional[str],
    cause_type: Optional[str],
    detailed_cause: dict[str, Optional[str]],
    road_or_carriageway_or_lane_management_type: Optional[str],
    speed_management_type: Optional[str],
) -> Optional[str]:
    """Deterministic DGT DATEX2 subtype (HU-011).

    Precedence follows validated Fase 2 matrix:
    explicit traffic-impact management wins over underlying cause, then
    explicit cause/evidence. Returns None when evidence is insufficient or
    ambiguous. Never returns "unknown".
    """
    rt = _norm_token(record_type) or ""
    ct = _norm_token(cause_type) or ""
    mgmt = _norm_token(road_or_carriageway_or_lane_management_type)
    speed = _norm_token(speed_management_type)
    detailed = _detailed_values_lower(detailed_cause or {})
    detailed_vals = set(detailed.values())
    detailed_keys = set(detailed.keys())

    # 1. Explicit road/carriageway closure.
    if mgmt in _ROAD_CLOSURE_MGMT:
        return "road_closure"
    # 2. Explicit lane closure.
    if mgmt in _LANE_CLOSURE_MGMT:
        return "lane_closure"
    # 3. Explicit alternating traffic.
    if mgmt in _ALTERNATING_MGMT:
        return "alternating_traffic"
    # 4. Explicit lane restriction/management (no closure).
    if mgmt in _LANE_RESTRICTION_MGMT:
        return "lane_restriction"
    # 5. Explicit speed restriction.
    # Only explicitly recognized/validated speedManagementType values classify.
    # "other", unknown, or absent values are not evidence of a speed restriction.
    if speed in _SPEED_RESTRICTION_MGMT:
        return "speed_restriction"
    # 6. Explicit generic traffic restriction.
    if mgmt in _TRAFFIC_RESTRICTION_MGMT:
        return "traffic_restriction"

    # 7. Roadworks / maintenance (specific evidence only).
    # Do NOT classify from causeType=roadMaintenance alone; require explicit
    # validated maintenance-detail evidence or roadworks layout management.
    road_maintenance_detail = detailed.get("roadmaintenancetype")
    roadworks_evidence = (
        mgmt == "newroadworkslayout"
        or (road_maintenance_detail in _ROADWORKS_MAINTENANCE_TYPES)
    )
    if roadworks_evidence:
        return "roadworks"

    # 8. Accident.
    if ct == "accident" or "accidenttype" in detailed_keys or "accident" in detailed_vals:
        return "accident"

    # 9. Congestion / abnormal traffic.
    if ct == "abnormaltraffic" or "abnormaltraffictype" in detailed_keys or rt == "sit:abnormaltraffic":
        # abnormalTrafficType=slowTraffic observed; treat explicit abnormal traffic as congestion.
        return "congestion"

    # 10. Obstruction / physical impediment.
    obstruction_cause = ct in {
        "obstruction",
        "vehicleobstruction",
        "infrastructuredamageobstruction",
        "environmentalobstruction",
    }
    obstruction_detail = bool(detailed_keys & _OBSTRUCTION_DETAILED_KEYS)
    if obstruction_cause or obstruction_detail or rt in {"sit:generalobstruction", "sit:vehicleobstruction"}:
        # environmentalObstruction can be flooding/rockfalls/forestFire: map to obstruction in V1.
        return "obstruction"

    # 11. Weather / poor environment.
    weather_detail = detailed.get("poorenvironmenttype")
    if (
        ct == "poorenvironment"
        or rt in {"sit:poorenvironmentconditions", "sit:winterdrivingmanagement"}
        or weather_detail in _WEATHER_ENV_TYPES
        or "poorenvironmenttype" in detailed_keys
    ):
        return "weather"

    # 12. No sufficient evidence / ambiguous.
    return None


def _category_from_cause(cause_type: Optional[str], detailed: dict[str, Optional[str]], record_type: str) -> str:
    ct = (cause_type or "").strip().lower()
    # detailed cause values
    vals = {k.lower(): (v or "").lower() for k, v in detailed.items()}
    all_vals = " ".join([ct, *vals.values(), record_type.lower()])

    if "accident" in all_vals:
        return "accident"
    if "roadworks" in all_vals or "roadmaintenance" in all_vals or "maintenanceworks" in record_type.lower() or "construction" in all_vals:
        return "works"
    if "poorenv" in ct or "weather" in ct or any(x in all_vals for x in ["snow", "fog", "rain", "wind", "ice", "flood", "storm"]):
        return "weather"
    if "abnormaltraffic" in record_type.lower() or any(x in all_vals for x in ["congestion", "queueing", "slowtraffic"]):
        return "congestion"
    if any(x in all_vals for x in ["closed", "closure", "blocked"]):
        return "closure"
    if "speedmanagement" in record_type.lower():
        # often roadworks-related speed limit; if roadworks present it's works, else restriction
        if "roadworks" in all_vals or "roadmaintenance" in all_vals:
            return "works"
        return "restriction"
    if any(x in all_vals for x in ["obstruction", "objectontheroad", "vehicleobstruction", "animal", "broken"]):
        return "obstruction"
    if ct in {"obstruction", "infrastructuredamageobstruction", "environmentalobstruction"}:
        return "obstruction"
    if ct == "roadmaintenance":
        return "works"
    return "unknown"


def _title_for(category: str, cause_type: Optional[str], detailed: dict[str, Optional[str]], record_type: str) -> str:
    labels = {
        "accident": "Accidente",
        "works": "Obras / mantenimiento",
        "congestion": "Tráfico lento / congestión",
        "closure": "Corte / bloqueo",
        "weather": "Condiciones meteorológicas",
        "restriction": "Restricción",
        "obstruction": "Obstáculo en la vía",
        "other": "Incidencia de tráfico",
        "unknown": "Incidencia de tráfico",
    }
    base = labels.get(category, "Incidencia de tráfico")
    # add a small detail if available
    detail = None
    for key in ["poorEnvironmentType", "obstructionType", "roadMaintenanceType", "environmentalObstructionType", "infrastructureDamageType"]:
        if detailed.get(key):
            detail = detailed[key]
            break
    if detail:
        pretty = detail.replace("_", " ").replace("-", " ").strip()
        if pretty:
            return f"{base}: {pretty}"
    return base


def _extract_detailed_cause(cause_el: Optional[ET.Element]) -> dict[str, Optional[str]]:
    if cause_el is None:
        return {}
    out: dict[str, Optional[str]] = {}
    # direct children under detailedCauseType
    detailed = cause_el.find("sit:detailedCauseType", NS)
    if detailed is not None:
        for child in list(detailed):
            tag = child.tag.split("}", 1)[-1]
            if child.text and child.text.strip():
                out[tag] = child.text.strip()
    return out


def _extract_location(record: ET.Element) -> dict[str, Any]:
    loc_ref = record.find("sit:locationReference", NS)
    result: dict[str, Any] = {
        "road": None,
        "direction": None,
        "province": None,
        "municipality": None,
        "autonomousCommunity": None,
        "kmStart": None,
        "kmEnd": None,
        "latStart": None,
        "lonStart": None,
        "latEnd": None,
        "lonEnd": None,
        "locationType": None,
    }
    if loc_ref is None:
        return result
    result["locationType"] = _xsi_type(loc_ref)

    result["road"] = _txt(loc_ref, ".//loc:roadInformation/loc:roadName")
    # direction may appear in multiple places
    result["direction"] = _normalize_direction(
        _txt(loc_ref, ".//lse:tpegDirectionRoad") or _txt(loc_ref, ".//loc:tpegDirection")
    )

    # Point location
    point = loc_ref.find(".//loc:pointCoordinates", NS)
    if point is not None and result["latStart"] is None:
        result["latStart"] = _float(_txt(point, "loc:latitude"))
        result["lonStart"] = _float(_txt(point, "loc:longitude"))

    # Linear location from/to
    to_point = loc_ref.find(".//loc:to/loc:pointCoordinates", NS)
    from_point = loc_ref.find(".//loc:from/loc:pointCoordinates", NS)
    if from_point is not None:
        result["latStart"] = _float(_txt(from_point, "loc:latitude"))
        result["lonStart"] = _float(_txt(from_point, "loc:longitude"))
    if to_point is not None:
        result["latEnd"] = _float(_txt(to_point, "loc:latitude"))
        result["lonEnd"] = _float(_txt(to_point, "loc:longitude"))

    # admin/extension info - prefer from point extension, then to, then any
    for ext_path in [
        ".//loc:from/loc:_tpegNonJunctionPointExtension/loc:extendedTpegNonJunctionPoint",
        ".//loc:to/loc:_tpegNonJunctionPointExtension/loc:extendedTpegNonJunctionPoint",
        ".//loc:point/loc:_tpegNonJunctionPointExtension/loc:extendedTpegNonJunctionPoint",
        ".//lse:extendedTpegNonJunctionPoint",
    ]:
        ext = loc_ref.find(ext_path, NS)
        if ext is None:
            continue
        result["province"] = result["province"] or _txt(ext, "lse:province")
        result["municipality"] = result["municipality"] or _txt(ext, "lse:municipality")
        result["autonomousCommunity"] = result["autonomousCommunity"] or _txt(ext, "lse:autonomousCommunity")
        # km
        if result["kmStart"] is None:
            result["kmStart"] = _float(_txt(ext, "lse:kilometerPoint"))
    # for linear, try to pick from/to km separately
    from_ext = loc_ref.find(".//loc:from/loc:_tpegNonJunctionPointExtension/loc:extendedTpegNonJunctionPoint", NS)
    to_ext = loc_ref.find(".//loc:to/loc:_tpegNonJunctionPointExtension/loc:extendedTpegNonJunctionPoint", NS)
    if from_ext is not None:
        result["kmStart"] = _float(_txt(from_ext, "lse:kilometerPoint"))
        result["province"] = result["province"] or _txt(from_ext, "lse:province")
        result["municipality"] = result["municipality"] or _txt(from_ext, "lse:municipality")
        result["autonomousCommunity"] = result["autonomousCommunity"] or _txt(from_ext, "lse:autonomousCommunity")
    if to_ext is not None:
        result["kmEnd"] = _float(_txt(to_ext, "lse:kilometerPoint"))
        result["province"] = result["province"] or _txt(to_ext, "lse:province")
        result["municipality"] = result["municipality"] or _txt(to_ext, "lse:municipality")
        result["autonomousCommunity"] = result["autonomousCommunity"] or _txt(to_ext, "lse:autonomousCommunity")

    return result


def _build_geometry(loc: dict[str, Any]) -> Optional[dict[str, Any]]:
    lat1, lon1 = loc.get("latStart"), loc.get("lonStart")
    lat2, lon2 = loc.get("latEnd"), loc.get("lonEnd")
    if lat1 is not None and lon1 is not None and lat2 is not None and lon2 is not None:
        if (lat1, lon1) == (lat2, lon2):
            return {"type": "Point", "coordinates": [lon1, lat1]}
        return {"type": "LineString", "coordinates": [[lon1, lat1], [lon2, lat2]]}
    if lat1 is not None and lon1 is not None:
        return {"type": "Point", "coordinates": [lon1, lat1]}
    if lat2 is not None and lon2 is not None:
        return {"type": "Point", "coordinates": [lon2, lat2]}
    return None


def _format_location(road: str, loc: dict[str, Any]) -> str:
    parts: list[str] = []
    muni = loc.get("municipality")
    prov = loc.get("province")
    if muni and prov:
        parts.append(f"{muni} ({prov})")
    elif prov:
        parts.append(str(prov))
    elif muni:
        parts.append(str(muni))
    km1 = loc.get("kmStart")
    km2 = loc.get("kmEnd")
    if km1 is not None and km2 is not None and km1 != km2:
        parts.append(f"km {km1:g}-{km2:g}")
    elif km1 is not None:
        parts.append(f"km {km1:g}")
    elif km2 is not None:
        parts.append(f"km {km2:g}")
    if not parts:
        return road
    return ", ".join(parts)


def _safe_id_part(value: str) -> str:
    return "".join(ch for ch in value if ch.isalnum() or ch in {"-", "_", ":"}).strip() or "unknown"


def _safe_tag_for_log(tag: str) -> str:
    """Render an XML root tag for logs: bounded and restricted to safe characters.

    Feed content must never reach the logs verbatim (it is untrusted input).
    """
    text = "".join(
        ch if ch.isascii() and (ch.isalnum() or ch in {"-", "_", ".", ":"}) else "?"
        for ch in str(tag)
    )
    return text[:80] or "<empty>"


class DGTDatex2IncidentAdapter:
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

    def parse(self, xml_bytes: bytes, *, observed_at: Optional[datetime] = None) -> list[Incident]:
        observed_at = observed_at or datetime.now(timezone.utc)
        try:
            root = ET.fromstring(xml_bytes)
        except Exception as exc:
            raise ValueError(f"Invalid XML: {exc}") from exc

        # Basic sanity check
        tag = root.tag.split("}", 1)[-1]
        if tag != "payload":
            # still try to parse, but it's suspicious
            logger.warning("Unexpected DATEX2 root tag: %s", _safe_tag_for_log(tag))

        publication_time = _parse_dt(_txt(root, "com:publicationTime"))
        incidents: list[Incident] = []

        situation_records = root.findall(".//sit:situationRecord", NS)
        for situation in root.findall(".//sit:situation", NS):
            situation_id = situation.attrib.get("id")
            for record in situation.findall("sit:situationRecord", NS):
                incident = self._normalize_record(
                    record=record,
                    situation_id=situation_id,
                    publication_time=publication_time,
                    observed_at=observed_at,
                )
                if incident is not None:
                    incidents.append(incident)

        # Safety guard: if the XML contains situationRecord elements but we produced
        # zero normalized incidents, treat as suspicious/partial parse to avoid
        # mass-clearing existing active incidents.
        if not incidents and situation_records:
            raise ValueError(
                f"DATEX2 parse produced 0 incidents from {len(situation_records)} situationRecord elements"
            )

        return incidents

    def fetch_and_parse(self, *, observed_at: Optional[datetime] = None) -> list[Incident]:
        xml_bytes = self.fetch_xml()
        return self.parse(xml_bytes, observed_at=observed_at)

    def _normalize_record(
        self,
        *,
        record: ET.Element,
        situation_id: Optional[str],
        publication_time: Optional[datetime],
        observed_at: datetime,
    ) -> Optional[Incident]:
        record_id = record.attrib.get("id")
        version = record.attrib.get("version")
        record_type = _xsi_type(record) or "sit:SituationRecord"
        if not record_id:
            return None

        source_id = f"sit:{situation_id or 'unknown'}:rec:{record_id}"
        internal_id = f"dgt:{_safe_id_part(source_id)}"

        validity_status = _txt(record, "sit:validity/com:validityStatus")
        status = _map_status(validity_status)
        severity = _map_severity(_txt(record, "sit:severity"))

        cause_el = record.find("sit:cause", NS)
        cause_type = _txt(cause_el, "sit:causeType") if cause_el is not None else None
        detailed = _extract_detailed_cause(cause_el)
        category = _category_from_cause(cause_type, detailed, record_type)
        mgmt_type, speed_mgmt_type = _collect_management_types(record)
        subtype = normalize_incident_subtype(
            record_type=record_type,
            cause_type=cause_type,
            detailed_cause=detailed,
            road_or_carriageway_or_lane_management_type=mgmt_type,
            speed_management_type=speed_mgmt_type,
        )

        loc = _extract_location(record)
        road = _normalize_road(loc.get("road"))
        location_text = _format_location(road, loc)
        geometry = _build_geometry(loc)

        creation_time = _parse_dt(_txt(record, "sit:situationRecordCreationTime"))
        version_time = _parse_dt(_txt(record, "sit:situationRecordVersionTime"))
        start_time = _parse_dt(_txt(record, "sit:validity/com:validityTimeSpecification/com:overallStartTime"))
        end_time = _parse_dt(_txt(record, "sit:validity/com:validityTimeSpecification/com:overallEndTime"))

        title = _title_for(category, cause_type, detailed, record_type)
        description_parts = []
        if cause_type:
            description_parts.append(f"Causa: {cause_type}")
        if detailed:
            detail_str = ", ".join(f"{k}={v}" for k, v in detailed.items() if v)
            if detail_str:
                description_parts.append(f"Detalle: {detail_str}")
        if end_time:
            description_parts.append(f"Fin previsto: {end_time.isoformat()}")
        description = ". ".join(description_parts)

        lane_info = _txt(record, ".//loc:lane/loc:laneUsage")
        road_destination = _txt(record, ".//loc:roadInformation/loc:roadDestination")
        if road_destination:
            # include as context in location when useful
            if road_destination.lower() not in location_text.lower():
                location_text = f"{location_text} (sentido {road_destination})" if location_text else f"Sentido {road_destination}"

        return Incident(
            id=internal_id,
            sourceId=source_id,
            road=road,
            title=title,
            description=description,
            location=location_text,
            province=loc.get("province"),
            municipality=loc.get("municipality"),
            autonomousCommunity=loc.get("autonomousCommunity"),
            direction=loc.get("direction"),
            severity=severity,  # unknown unless explicit in source
            status=status,
            category=category,
            subtype=subtype,
            reportedAt=creation_time or start_time,
            updatedAt=version_time or creation_time or publication_time or observed_at,
            startAt=start_time,
            endAt=end_time,
            geometry=geometry,
            laneInfo=lane_info,
            source=self.source,
            observedAt=observed_at,
            freshness="live",
            raw={
                "sourceKey": SOURCE_KEY,
                "situationId": situation_id,
                "recordId": record_id,
                "version": version,
                "recordType": record_type,
                "validityStatus": validity_status,
                "causeType": cause_type,
                "detailedCause": detailed,
                "managementTypeRaw": mgmt_type,
                "speedManagementTypeRaw": speed_mgmt_type,
                "publicationTime": publication_time.isoformat() if publication_time else None,
            },
        )
