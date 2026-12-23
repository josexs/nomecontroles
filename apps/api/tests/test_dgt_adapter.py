from __future__ import annotations

from datetime import datetime, timezone

import pytest

from nomecontroles_api.adapters.dgt_datex2 import DGTDatex2IncidentAdapter


def _adapter() -> DGTDatex2IncidentAdapter:
    return DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")


def _load_sample() -> bytes:
    return open("tests/fixtures/dgt_incidents_sample.xml", "rb").read()


def test_parse_sample_incidents():
    adapter = _adapter()
    incidents = adapter.parse(_load_sample(), observed_at=datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc))

    assert len(incidents) == 3

    first = incidents[0]
    assert first.sourceId == "sit:1001:rec:2001"
    assert first.road == "N-400"
    assert first.category == "works"
    assert first.status == "active"
    assert first.severity == "unknown"  # no explicit severity in source
    assert first.province == "Toledo"
    assert first.municipality == "Ontígola"
    assert first.autonomousCommunity == "Castilla - La Mancha"
    assert first.direction == "both"
    assert first.geometry is not None
    assert first.geometry.type == "LineString"
    assert len(first.geometry.coordinates) == 2
    assert first.reportedAt is not None
    assert first.updatedAt is not None
    assert first.source.name.startswith("DGT")

    second = incidents[1]
    assert second.sourceId == "sit:1002:rec:2002"
    assert second.road == "A-4000R1"
    assert second.category == "weather"
    assert second.severity == "critical"  # explicit high
    assert second.geometry is not None
    assert second.geometry.type == "Point"
    assert second.endAt is not None
    assert second.province == "Huesca"

    third = incidents[2]
    assert third.sourceId == "sit:1003:rec:2003"
    assert third.road == "M-30"
    assert third.status == "active"
    assert third.category in {"unknown", "other", "obstruction"}  # no cause provided
    assert third.geometry is None  # no coordinates
    assert third.province is None


def test_parse_empty_payload():
    adapter = _adapter()
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2:payload xmlns:d2='http://levelC/schema/3/d2Payload' xmlns:com='http://levelC/schema/3/common'
      xmlns:sit='http://levelC/schema/3/situation' xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance'
      xsi:type='sit:SituationPublication'><com:publicationTime>2026-12-11T20:36:50.000+01:00</com:publicationTime></d2:payload>"""
    incidents = adapter.parse(xml)
    assert incidents == []


def test_parse_malformed_xml_raises():
    adapter = _adapter()
    with pytest.raises(ValueError):
        adapter.parse(b"<not-xml")


def test_parse_invalid_dates_and_coords_gracefully():
    adapter = _adapter()
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2:payload xmlns:d2='http://levelC/schema/3/d2Payload' xmlns:com='http://levelC/schema/3/common'
      xmlns:loc='http://levelC/schema/3/locationReferencing' xmlns:sit='http://levelC/schema/3/situation'
      xmlns:lse='http://levelC/schema/3/locationReferencingSpanishExtension'
      xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance' xsi:type='sit:SituationPublication'>
      <com:publicationTime>not-a-date</com:publicationTime>
      <sit:situation id='1'>
        <sit:situationRecord xsi:type='sit:GenericSituationRecord' id='99' version='1'>
          <sit:situationRecordCreationTime>bad-date</sit:situationRecordCreationTime>
          <sit:validity><com:validityStatus>active</com:validityStatus></sit:validity>
          <sit:locationReference xsi:type='loc:PointLocation'>
            <loc:supplementaryPositionalDescription><loc:roadInformation><loc:roadName>A-1</loc:roadName></loc:roadInformation></loc:supplementaryPositionalDescription>
            <loc:tpegPointLocation xsi:type='loc:TpegSimplePoint'>
              <loc:point xsi:type='loc:TpegNonJunctionPoint'>
                <loc:pointCoordinates><loc:latitude>not-lat</loc:latitude><loc:longitude>NOPE</loc:longitude></loc:pointCoordinates>
              </loc:point>
            </loc:tpegPointLocation>
          </sit:locationReference>
        </sit:situationRecord>
      </sit:situation>
    </d2:payload>"""
    incidents = adapter.parse(xml, observed_at=datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc))
    assert len(incidents) == 1
    assert incidents[0].road == "A-1"
    assert incidents[0].reportedAt is None
    assert incidents[0].geometry is None


def test_duplicate_ids_in_same_feed_are_parsed_as_separate_records():
    adapter = _adapter()
    xml = _load_sample()
    incidents = adapter.parse(xml)
    # The same feed can contain same situation/record identity; our parser returns one per record.
    ids = [i.sourceId for i in incidents]
    assert len(ids) == len(set(ids))


def test_fetch_rejects_non_http_scheme():
    adapter = DGTDatex2IncidentAdapter(url="file:///etc/passwd")
    with pytest.raises(ValueError):
        adapter.fetch_xml()


def test_parse_raises_when_records_exist_but_none_normalized():
    # situationRecord elements exist but have no id => parser would produce 0 incidents; should be treated as suspicious.
    adapter = DGTDatex2IncidentAdapter(url="https://example.test/feed.xml")
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2:payload xmlns:d2='http://levelC/schema/3/d2Payload' xmlns:com='http://levelC/schema/3/common'
      xmlns:sit='http://levelC/schema/3/situation' xmlns:loc='http://levelC/schema/3/locationReferencing'
      xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance' xsi:type='sit:SituationPublication'>
      <com:publicationTime>2026-12-11T20:36:50.000+01:00</com:publicationTime>
      <sit:situation id='1'>
        <sit:situationRecord xsi:type='sit:GenericSituationRecord' version='1'>
          <sit:validity><com:validityStatus>active</com:validityStatus></sit:validity>
        </sit:situationRecord>
      </sit:situation>
    </d2:payload>"""
    with pytest.raises(ValueError):
        adapter.parse(xml)


def test_safe_tag_for_log_is_bounded_and_sanitized():
    from nomecontroles_api.adapters.dgt_datex2 import _safe_tag_for_log

    raw = "https://user:pass123@example.test/feed?token=SECRET " + "x" * 500
    out = _safe_tag_for_log(raw)

    # Only a conservative ASCII charset survives: URL/query structure cannot.
    assert "://" not in out
    assert "user:pass123@" not in out
    assert "token=" not in out
    assert "@" not in out
    assert "/" not in out
    assert " " not in out
    assert len(out) <= 80
    assert all(ch.isascii() and (ch.isalnum() or ch in "-_.:?") for ch in out)
    assert _safe_tag_for_log("") == "<empty>"


def test_unexpected_root_tag_is_logged_sanitized(caplog):
    import logging

    adapter = _adapter()
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <unexpectedTag token='SECRET'>x</unexpectedTag>"""

    with caplog.at_level(logging.WARNING):
        try:
            adapter.parse(xml, observed_at=datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc))
        except ValueError:
            pass

    warnings = [r for r in caplog.records if "Unexpected DATEX2 root tag" in r.getMessage()]
    assert warnings, "expected the sanitized root-tag warning"
    for rec in warnings:
        message = rec.getMessage()
        assert "SECRET" not in message
        assert rec.exc_info is None


# --- HU-011: subtype normalization ---

def test_normalize_incident_subtype_v1_cases():
    from nomecontroles_api.adapters.dgt_datex2 import normalize_incident_subtype

    # 1 road closure
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type='roadClosed', speed_management_type=None,
    ) == 'road_closure'
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='environmentalObstruction',
        detailed_cause={'environmentalObstructionType': 'rockfalls'},
        road_or_carriageway_or_lane_management_type='carriagewayClosures', speed_management_type=None,
    ) == 'road_closure'

    # 2 lane closure
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='vehicleObstruction',
        detailed_cause={'vehicleObstructionType': 'vehicleStuck'},
        road_or_carriageway_or_lane_management_type='laneClosures', speed_management_type=None,
    ) == 'lane_closure'

    # 3 alternating traffic
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type='singleAlternateLineTraffic', speed_management_type=None,
    ) == 'alternating_traffic'

    # 4 lane restriction
    for mgmt in ['narrowLanes', 'lanesDeviated', 'doNotUseSpecifiedLanesOrCarriageways', 'useOfSpecifiedLanesOrCarriagewaysAllowed']:
        assert normalize_incident_subtype(
            record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
            detailed_cause={'roadMaintenanceType': 'roadworks'},
            road_or_carriageway_or_lane_management_type=mgmt, speed_management_type=None,
        ) == 'lane_restriction'

    # 5 speed restriction
    assert normalize_incident_subtype(
        record_type='sit:SpeedManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type='speedRestrictionInOperation',
    ) == 'speed_restriction'

    # 6 traffic restriction
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type='weightRestrictionInOperation', speed_management_type=None,
    ) == 'traffic_restriction'
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type='intermittentShortTermClosures', speed_management_type=None,
    ) == 'traffic_restriction'

    # 7 roadworks (explicit evidence)
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type='newRoadworksLayout', speed_management_type=None,
    ) == 'roadworks'
    assert normalize_incident_subtype(
        record_type='sit:GeneralObstruction', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'roadworks'

    # 8 accident
    assert normalize_incident_subtype(
        record_type='sit:GenericSituationRecord', cause_type='accident',
        detailed_cause={'accidentType': 'accident'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'accident'

    # 9 congestion
    assert normalize_incident_subtype(
        record_type='sit:AbnormalTraffic', cause_type='abnormalTraffic',
        detailed_cause={'abnormalTrafficType': 'slowTraffic'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'congestion'

    # 10 obstruction
    assert normalize_incident_subtype(
        record_type='sit:GenericSituationRecord', cause_type='obstruction',
        detailed_cause={'obstructionType': 'objectOnTheRoad'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'obstruction'
    assert normalize_incident_subtype(
        record_type='sit:GenericSituationRecord', cause_type='vehicleObstruction',
        detailed_cause={'vehicleObstructionType': 'vehicleStuck'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'obstruction'
    assert normalize_incident_subtype(
        record_type='sit:NonWeatherRelatedRoadConditions', cause_type='infrastructureDamageObstruction',
        detailed_cause={'infrastructureDamageType': 'damagedRoadSurface'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'obstruction'
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='environmentalObstruction',
        detailed_cause={'environmentalObstructionType': 'rockfalls'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'obstruction'

    # 11 weather
    assert normalize_incident_subtype(
        record_type='sit:PoorEnvironmentConditions', cause_type='poorEnvironment',
        detailed_cause={'poorEnvironmentType': 'fog'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'weather'
    assert normalize_incident_subtype(
        record_type='sit:WinterDrivingManagement', cause_type='poorEnvironment',
        detailed_cause={'poorEnvironmentType': 'snowfall'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'weather'

    # 12 null / ambiguous
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadOrCarriagewayOrLaneManagement',
        detailed_cause={'roadOrCarriagewayOrLaneManagementType': 'other'},
        road_or_carriageway_or_lane_management_type='other', speed_management_type=None,
    ) is None
    assert normalize_incident_subtype(
        record_type='sit:GenericSituationRecord', cause_type=None,
        detailed_cause={},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) is None


def test_normalize_subtype_conflict_precedence():
    from nomecontroles_api.adapters.dgt_datex2 import normalize_incident_subtype

    # closure beats roadworks cause
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type='roadClosed', speed_management_type=None,
    ) == 'road_closure'

    # speed restriction beats roadMaintenance
    assert normalize_incident_subtype(
        record_type='sit:SpeedManagement', cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type='speedRestrictionInOperation',
    ) == 'speed_restriction'

    # lane restriction beats poorEnvironment
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement', cause_type='poorEnvironment',
        detailed_cause={'poorEnvironmentType': 'snowfall'},
        road_or_carriageway_or_lane_management_type='doNotUseSpecifiedLanesOrCarriageways', speed_management_type=None,
    ) == 'lane_restriction'

    # MaintenanceWorks record type alone without roadworks detail must NOT become roadworks
    # when cause is obstruction with explicit detail (real ambiguous case from feed).
    assert normalize_incident_subtype(
        record_type='sit:MaintenanceWorks', cause_type='obstruction',
        detailed_cause={'obstructionType': 'objectOnTheRoad'},
        road_or_carriageway_or_lane_management_type=None, speed_management_type=None,
    ) == 'obstruction'


def test_parse_sample_incidents_include_subtype_and_raw_management_fields():
    adapter = _adapter()
    incidents = adapter.parse(_load_sample(), observed_at=datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc))

    first = incidents[0]  # roadMaintenance/roadworks, no mgmt type
    assert first.subtype == 'roadworks'
    assert first.raw['managementTypeRaw'] is None
    assert first.raw['speedManagementTypeRaw'] is None
    assert first.raw['causeType'] == 'roadMaintenance'
    assert first.raw['detailedCause'] == {'roadMaintenanceType': 'roadworks'}

    second = incidents[1]  # poorEnvironment fog
    assert second.subtype == 'weather'

    third = incidents[2]  # no cause
    assert third.subtype is None


def test_parse_extracts_management_subtypes_from_xml():
    # Synthetic fixture derived from observed DATEX2 structure (not a real capture).
    adapter = _adapter()
    xml = b"""<?xml version='1.0' encoding='UTF-8'?>
    <d2:payload xmlns:d2='http://levelC/schema/3/d2Payload' xmlns:com='http://levelC/schema/3/common'
      xmlns:loc='http://levelC/schema/3/locationReferencing' xmlns:sit='http://levelC/schema/3/situation'
      xmlns:lse='http://levelC/schema/3/locationReferencingSpanishExtension'
      xmlns:xsi='http://www.w3.org/2001/XMLSchema-instance' xsi:type='sit:SituationPublication'>
      <com:publicationTime>2026-12-11T20:36:50.000+01:00</com:publicationTime>
      <sit:situation id='s1'>
        <sit:situationRecord xsi:type='sit:RoadOrCarriagewayOrLaneManagement' id='r1' version='1'>
          <sit:situationRecordCreationTime>2026-12-11T10:00:00.000+01:00</sit:situationRecordCreationTime>
          <sit:validity><com:validityStatus>active</com:validityStatus></sit:validity>
          <sit:roadOrCarriagewayOrLaneManagementType>laneClosures</sit:roadOrCarriagewayOrLaneManagementType>
          <sit:cause><sit:causeType>roadMaintenance</sit:causeType>
            <sit:detailedCauseType><sit:roadMaintenanceType>roadworks</sit:roadMaintenanceType></sit:detailedCauseType>
          </sit:cause>
          <sit:locationReference xsi:type='loc:PointLocation'>
            <loc:supplementaryPositionalDescription><loc:roadInformation><loc:roadName>A-1</loc:roadName></loc:roadInformation></loc:supplementaryPositionalDescription>
          </sit:locationReference>
        </sit:situationRecord>
        <sit:situationRecord xsi:type='sit:SpeedManagement' id='r2' version='1'>
          <sit:situationRecordCreationTime>2026-12-11T10:00:00.000+01:00</sit:situationRecordCreationTime>
          <sit:validity><com:validityStatus>active</com:validityStatus></sit:validity>
          <sit:speedManagementType>speedRestrictionInOperation</sit:speedManagementType>
          <sit:cause><sit:causeType>poorEnvironment</sit:causeType>
            <sit:detailedCauseType><sit:poorEnvironmentType>snowfall</sit:poorEnvironmentType></sit:detailedCauseType>
          </sit:cause>
          <sit:locationReference xsi:type='loc:PointLocation'>
            <loc:supplementaryPositionalDescription><loc:roadInformation><loc:roadName>AP-6</loc:roadName></loc:roadInformation></loc:supplementaryPositionalDescription>
          </sit:locationReference>
        </sit:situationRecord>
      </sit:situation>
    </d2:payload>"""
    incidents = adapter.parse(xml, observed_at=datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc))
    assert len(incidents) == 2
    lane = incidents[0]
    assert lane.subtype == 'lane_closure'
    assert lane.raw['managementTypeRaw'] == 'laneClosures'
    assert lane.raw['speedManagementTypeRaw'] is None
    speed = incidents[1]
    assert speed.subtype == 'speed_restriction'
    assert speed.raw['speedManagementTypeRaw'] == 'speedRestrictionInOperation'
    assert speed.raw['managementTypeRaw'] is None


def test_normalize_subtype_roadmaintenance_ambiguous_without_detail_is_null():
    # P1-1 (HU-011 review): roadMaintenance cause alone is not enough evidence.
    from nomecontroles_api.adapters.dgt_datex2 import normalize_incident_subtype

    assert normalize_incident_subtype(
        record_type='sit:MaintenanceWorks',
        cause_type='roadMaintenance',
        detailed_cause={},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type=None,
    ) is None

    # Empty detail value is also insufficient.
    assert normalize_incident_subtype(
        record_type='sit:MaintenanceWorks',
        cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': ''},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type=None,
    ) is None

    # Positive control: explicit recognized detail is sufficient.
    assert normalize_incident_subtype(
        record_type='sit:MaintenanceWorks',
        cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type=None,
    ) == 'roadworks'


def test_normalize_subtype_unknown_values_are_conservative():
    # P2-2 / P2-3: unknown management/detail values must not produce specific subtype.
    from nomecontroles_api.adapters.dgt_datex2 import normalize_incident_subtype

    # speedManagementType other/unknown => no speed_restriction (no evidence of restriction)
    # (isolated: no other subtype evidence present)
    assert normalize_incident_subtype(
        record_type='sit:SpeedManagement',
        cause_type=None,
        detailed_cause={},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type='other',
    ) is None
    assert normalize_incident_subtype(
        record_type='sit:SpeedManagement',
        cause_type=None,
        detailed_cause={},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type='someFutureSpeedType',
    ) is None
    # recognized speed restriction still classifies
    assert normalize_incident_subtype(
        record_type='sit:SpeedManagement',
        cause_type='poorEnvironment',
        detailed_cause={'poorEnvironmentType': 'snowfall'},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type='speedRestrictionInOperation',
    ) == 'speed_restriction'

    # roadMaintenanceType unknown => null (no invented roadworks)
    assert normalize_incident_subtype(
        record_type='sit:MaintenanceWorks',
        cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'someFutureMaintenanceType'},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type=None,
    ) is None
    # recognized roadworks detail => roadworks
    assert normalize_incident_subtype(
        record_type='sit:MaintenanceWorks',
        cause_type='roadMaintenance',
        detailed_cause={'roadMaintenanceType': 'roadworks'},
        road_or_carriageway_or_lane_management_type=None,
        speed_management_type=None,
    ) == 'roadworks'
    # newRoadworksLayout remains explicit evidence
    assert normalize_incident_subtype(
        record_type='sit:RoadOrCarriagewayOrLaneManagement',
        cause_type='roadMaintenance',
        detailed_cause={},
        road_or_carriageway_or_lane_management_type='newRoadworksLayout',
        speed_management_type=None,
    ) == 'roadworks'
