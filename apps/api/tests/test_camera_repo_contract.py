from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Optional

import pytest

from nomecontroles_api.domain.models import Camera, GeoJSONGeometry, SourceRef
from nomecontroles_api.repositories.memory import InMemoryCameraRepository
from nomecontroles_api.repositories.mongo import MongoCameraRepository

SOURCE = "dgt_cameras_v37"


def _cam(source_id: str, road: str, province: Optional[str] = None) -> Camera:
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    return Camera(
        id=f"dgtcam:{source_id}",
        sourceId=source_id,
        name=f"{road} · test",
        road=road,
        province=province,
        direction="negative",
        status="unknown",
        geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 42.2]),
        source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
        observedAt=now,
        lastUpdateAt=now,
        freshness="live",
        raw={},
    )


# --- Minimal in-memory stand-in for a pymongo collection -------------------
# Supports only the operators used by MongoCameraRepository, so the contract
# tests run without a real MongoDB instance.


class _FakeResult:
    def __init__(self, upserted_id=None, matched_count=0):
        self.upserted_id = upserted_id
        self.matched_count = matched_count


class _FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]):
        self._docs = list(docs)

    def sort(self, keys):
        docs = self._docs
        for key, direction in reversed(keys):
            docs = sorted(docs, key=lambda d: _nested(d, key), reverse=(direction < 0))
        return _FakeCursor(docs)

    def skip(self, n: int):
        return _FakeCursor(self._docs[n:])

    def limit(self, n: int):
        return _FakeCursor(self._docs[:n])

    def __iter__(self):
        return iter(self._docs)


def _nested(doc: dict[str, Any], dotted: str):
    cur: Any = doc
    for part in dotted.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def _resolve_expr(doc: dict[str, Any], expr: Any) -> Any:
    if isinstance(expr, str) and expr.startswith("$"):
        return _nested(doc, expr[1:])
    if isinstance(expr, dict):
        if "$ifNull" in expr:
            args = expr["$ifNull"]
            if not isinstance(args, list) or len(args) < 2:
                raise NotImplementedError("$ifNull requires a 2-element list")
            value = _resolve_expr(doc, args[0])
            if value is None:
                return _resolve_expr(doc, args[1])
            return value
        if "$toString" in expr:
            value = _resolve_expr(doc, expr["$toString"])
            if value is None:
                return None
            return str(value)
        if "$regexMatch" in expr:
            spec = expr["$regexMatch"]
            inp = _resolve_expr(doc, spec.get("input"))
            if not isinstance(inp, str):
                # Mongo $regexMatch requires a string input; fail loudly so tests
                # catch null/missing handling bugs instead of masking them.
                raise TypeError(f"$regexMatch input must be string, got {type(inp).__name__}")
            pattern = spec.get("regex", "")
            flags = re.IGNORECASE if spec.get("options") == "i" else 0
            return re.search(pattern, inp, flags) is not None
    return expr


def _matches(doc: dict[str, Any], query: dict[str, Any]) -> bool:
    for key, cond in query.items():
        if key == "$or":
            if not any(_matches(doc, clause) for clause in cond):
                return False
            continue
        if key == "$expr":
            if not bool(_resolve_expr(doc, cond)):
                return False
            continue
        value = _nested(doc, key)
        if isinstance(cond, dict) and "$regex" in cond:
            flags = re.IGNORECASE if cond.get("$options") == "i" else 0
            if not isinstance(value, str) or not re.search(cond["$regex"], value, flags):
                return False
        elif isinstance(cond, dict) and "$options" in cond and "$regex" not in cond:
            return False
        elif isinstance(cond, dict):
            # unsupported operator in fake
            raise NotImplementedError(f"Unsupported operator in fake: {cond!r}")
        else:
            if value != cond:
                return False
    return True


class _FakeCollection:
    def __init__(self):
        self._docs: list[dict[str, Any]] = []
        self._seq = 0

    def create_index(self, *args, **kwargs):
        return "index"

    def _key_filter(self, doc, filtr):
        return _matches(doc, filtr)

    def update_one(self, filtr, update, upsert=False):
        for doc in self._docs:
            if self._key_filter(doc, filtr):
                doc.update(update["$set"])
                return _FakeResult(matched_count=1)
        if upsert:
            self._seq += 1
            new_doc = dict(update["$set"])
            new_doc["_id"] = self._seq
            self._docs.append(new_doc)
            return _FakeResult(upserted_id=self._seq)
        return _FakeResult()

    def find_one(self, filtr):
        for doc in self._docs:
            if self._key_filter(doc, filtr):
                return dict(doc)
        return None

    def find(self, query):
        return _FakeCursor([d for d in self._docs if _matches(d, query)])

    def count_documents(self, query):
        return sum(1 for d in self._docs if _matches(d, query))


@pytest.fixture(params=["memory", "mongo"])
def repo(request):
    if request.param == "memory":
        return InMemoryCameraRepository()
    return MongoCameraRepository({"cameras": _FakeCollection()})


def _seed(repo):
    repo.upsert_cameras(SOURCE, [_cam("1", "A-62", "BURGOS"), _cam("2", "A-62", "MADRID"), _cam("3", "A-621", "BURGOS"), _cam("4", "A-6", "MADRID")])


def test_exact_road_match_case_insensitive(repo):
    _seed(repo)
    items, total = repo.list_cameras(road="A-62")
    assert total == 2
    assert {i.sourceId for i in items} == {"1", "2"}

    items, total = repo.list_cameras(road="a-62")
    assert total == 2


def test_partial_road_does_not_match(repo):
    _seed(repo)
    # "A-6" must NOT match "A-62"/"A-621" (exact match, case-insensitive).
    items, total = repo.list_cameras(road="A-6")
    assert total == 1
    assert items[0].sourceId == "4"

    items, total = repo.list_cameras(road="A-621")
    assert total == 1
    assert items[0].sourceId == "3"


def test_province_case_insensitive(repo):
    _seed(repo)
    _items, total = repo.list_cameras(province="burgos")
    assert total == 2
    _items, total = repo.list_cameras(province="BURGOS")
    assert total == 2


def test_road_and_province_combined(repo):
    _seed(repo)
    items, total = repo.list_cameras(road="A-62", province="madrid")
    assert total == 1
    assert items[0].sourceId == "2"


def test_pagination_total_coherent(repo):
    _seed(repo)
    page1, total = repo.list_cameras(limit=2, offset=0)
    page2, _total2 = repo.list_cameras(limit=2, offset=2)
    assert total == 4
    assert len(page1) == 2
    assert len(page2) == 2
    assert {i.sourceId for i in page1} | {i.sourceId for i in page2} == {"1", "2", "3", "4"}

    empty, total3 = repo.list_cameras(limit=2, offset=10)
    assert empty == []
    assert total3 == 4


def test_upsert_is_idempotent(repo):
    repo.upsert_cameras(SOURCE, [_cam("9", "A-1", "MADRID")])
    res = repo.upsert_cameras(SOURCE, [_cam("9", "A-1", "MADRID")])
    assert res == {"inserted": 0, "updated": 1, "total": 1}
    _items, total = repo.list_cameras()
    assert total == 1


def test_get_camera_by_id(repo):
    _seed(repo)
    found = repo.get_camera("dgtcam:1")
    assert found is not None
    assert found.road == "A-62"
    assert repo.get_camera("dgtcam:missing") is None


def _cam_full(source_id: str, road: str, province: str, *, destination: str | None = None, km: float | None = None, direction: str = "negative") -> Camera:
    now = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
    return Camera(
        id=f"dgtcam:{source_id}",
        sourceId=source_id,
        name=f"{road} · {destination or 'test'}",
        road=road,
        roadDestination=destination,
        kilometerPoint=km,
        province=province,
        direction=direction,
        status="unknown",
        geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 42.2]),
        source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
        observedAt=now,
        lastUpdateAt=now,
        freshness="live",
        raw={},
    )


def _seed_search(repo):
    repo.upsert_cameras(SOURCE, [
        _cam_full("163994", "M-601", "MADRID", destination="MADRID", km=12.5),
        _cam_full("163996", "CL-601", "SEGOVIA", destination="MADRID", km=24.0),
        _cam_full("161042", "SG-615", "SEGOVIA", destination="MADRID", km=6.7),
        _cam_full("999001", "A-6", "MADRID", destination="A CORUÑA", km=None),
    ])


def test_q_matches_source_id(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="163994")
    assert total == 1
    assert items[0].sourceId == "163994"


def test_q_matches_internal_id(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="dgtcam:163994")
    assert total == 1
    assert items[0].id == "dgtcam:163994"


def test_q_matches_road_name_case_insensitive(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="m-601")
    assert total == 1
    assert items[0].road == "M-601"


def test_q_matches_kilometer_point_decimal(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="12.5")
    assert total == 1
    assert items[0].sourceId == "163994"


def test_q_matches_kilometer_point_substring(repo):
    _seed_search(repo)
    # substring matching: "12" matches "12.5"
    items, total = repo.list_cameras(q="12")
    assert total == 1
    assert items[0].sourceId == "163994"


def test_q_matches_integer_valued_kilometer_point(repo):
    _seed_search(repo)
    # 24.0 is stored as float; searching "24" and "24.0" should both match
    items, total = repo.list_cameras(q="24")
    assert total == 1
    assert items[0].sourceId == "163996"
    items, total = repo.list_cameras(q="24.0")
    assert total == 1
    assert items[0].sourceId == "163996"


def test_q_matches_province_or_destination(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="segovia")
    assert total == 2
    assert {i.sourceId for i in items} == {"163996", "161042"}


def test_q_matches_destination_name(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="Navacerrada")
    # No camera has Navacerrada in these fields; should not regress to false positives.
    assert total == 0


def test_q_no_match_returns_empty(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="999999")
    assert total == 0
    assert items == []


def test_q_blank_or_spaces_returns_all(repo):
    _seed_search(repo)
    _, total_all = repo.list_cameras()
    _, total_empty = repo.list_cameras(q="")
    _, total_spaces = repo.list_cameras(q="   ")
    assert total_empty == total_all
    assert total_spaces == total_all


def test_q_ignores_null_fields(repo):
    _seed_search(repo)
    # camera 999001 has km=None; searching for "None" must not match it
    items, total = repo.list_cameras(q="None")
    assert total == 0


def test_q_combined_with_road_filter(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(road="M-601", q="163994")
    assert total == 1
    assert items[0].sourceId == "163994"
    items, total = repo.list_cameras(road="A-6", q="163994")
    assert total == 0


def test_q_does_not_error_when_kilometer_point_is_null(repo):
    _seed_search(repo)  # includes 999001 with km=None
    # search by identifier should still work when some docs have null km
    items, total = repo.list_cameras(q="999001")
    assert total == 1
    assert items[0].kilometerPoint is None
    # numeric/km-like search must not error and must not match null km
    items, total = repo.list_cameras(q="12.5")
    assert total == 1
    assert items[0].sourceId == "163994"


def test_q_none_string_does_not_match_null_or_missing_kilometer_point(repo):
    _seed_search(repo)
    items, total = repo.list_cameras(q="None")
    assert total == 0
    # also for explicit null field
    items, total = repo.list_cameras(q="null")
    assert total == 0


def test_q_does_not_error_when_kilometer_point_field_missing_mongo():
    # Raw Mongo-shaped doc without kilometerPoint field (legacy/partial doc case).
    col = _FakeCollection()
    col._docs.append({
        "id": "dgtcam:old1",
        "sourceId": "old1",
        "name": "A-1 · test",
        "road": "A-1",
        "roadDestination": None,
        "province": "MADRID",
        "direction": "positive",
        "status": "unknown",
        "kilometerPoint": None,  # explicit null
        "source": {"name": "DGT (NAP DATEX2 v3.7 cameras)", "kind": "official", "url": None},
        "freshness": "live",
        "raw": {},
    })
    repo = MongoCameraRepository({"cameras": col})
    items, total = repo.list_cameras(q="old1")
    assert total == 1
    items, total = repo.list_cameras(q="12.5")
    assert total == 0

    # truly missing field
    col._docs.append({
        "id": "dgtcam:old2",
        "sourceId": "old2",
        "name": "A-2 · test",
        "road": "A-2",
        "roadDestination": None,
        "province": "MADRID",
        "direction": "positive",
        "status": "unknown",
        # kilometerPoint intentionally missing
        "source": {"name": "DGT (NAP DATEX2 v3.7 cameras)", "kind": "official", "url": None},
        "freshness": "live",
        "raw": {},
    })
    items, total = repo.list_cameras(q="old2")
    assert total == 1
    items, total = repo.list_cameras(q="12")
    assert total == 0
    items, total = repo.list_cameras(q="None")
    assert total == 0
