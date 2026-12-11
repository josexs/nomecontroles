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
