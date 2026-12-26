from __future__ import annotations

from datetime import datetime, timezone

import mongomock
from fastapi.testclient import TestClient

import nomecontroles_api.repositories.mongo as mongo_module
from nomecontroles_api.adapters.dgt_cameras import SOURCE_KEY as CAM_SOURCE_KEY
from nomecontroles_api.api.app import create_app
from nomecontroles_api.core.config import Settings
from nomecontroles_api.domain.models import Camera, CameraImageCheck, GeoJSONGeometry, SourceRef
from nomecontroles_api.repositories.mongo import MongoCameraImageCheckRepository, MongoCameraRepository


def _settings(**overrides):
    base = dict(
        APP_ENV="test",
        DGT_INCIDENTS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERAS_POLL_INTERVAL_SECONDS=0,
        DGT_RADARS_POLL_INTERVAL_SECONDS=0,
        DGT_CAMERA_IMAGE_PROBE_ENABLED=False,
        MONGODB_URI="mongodb://testhost:27017/db",
        MONGODB_DATABASE="nomecontroles_test",
        CORS_ORIGINS="http://localhost:3100",
    )
    base.update(overrides)
    return Settings(**base)


def _camera(source_id: str = "161041") -> Camera:
    now = datetime(2026, 12, 21, 10, 0, tzinfo=timezone.utc)
    return Camera(
        id=f"dgtcam:{source_id}",
        sourceId=source_id,
        name="M-601 · test",
        road="M-601",
        province="MADRID",
        direction="positive",
        status="unknown",
        geometry=GeoJSONGeometry(type="Point", coordinates=[-3.9, 40.7]),
        source=SourceRef(name="DGT (NAP DATEX2 v3.7 cameras)", kind="official"),
        observedAt=now,
        lastUpdateAt=now,
        imageUrl="https://etraffic.dgt.es/camarasEtraffic/161041.jpg",
        freshness="live",
        raw={},
    )


def _check(camera_id: str = "dgtcam:161041", source_id: str = "161041", *, checked_at: datetime | None = None) -> CameraImageCheck:
    return CameraImageCheck(
        cameraId=camera_id,
        sourceId=source_id,
        imageUrl="https://etraffic.dgt.es/camarasEtraffic/161041.jpg",
        status="available",
        checkedAt=checked_at or datetime(2026, 12, 21, 11, 30, tzinfo=timezone.utc),
        checkMethod="head",
        httpStatus=200,
        contentType="image/jpeg",
        contentLength=12345,
        lastModified="Mon, 21 Dec 2026 11:56:43 GMT",
        latencyMs=87,
        errorCode=None,
    )


def test_mongo_camera_image_check_upsert_and_get_by_camera_id():
    db = mongomock.MongoClient().db
    repo = MongoCameraImageCheckRepository(db)
    repo.ensure_indexes()

    repo.upsert(_check())
    got = repo.get_by_camera_id("dgtcam:161041")

    assert got is not None
    assert got.cameraId == "dgtcam:161041"
    assert got.sourceId == "161041"
    assert got.status == "available"
    assert got.checkedAt == datetime(2026, 12, 21, 11, 30, tzinfo=timezone.utc)
    assert got.checkMethod == "head"
    assert got.httpStatus == 200
    assert got.contentType == "image/jpeg"
    assert got.contentLength == 12345
    assert got.lastModified == "Mon, 21 Dec 2026 11:56:43 GMT"
    assert got.latencyMs == 87
    assert got.errorCode is None


def test_mongo_camera_image_check_list_by_camera_ids_and_missing():
    db = mongomock.MongoClient().db
    repo = MongoCameraImageCheckRepository(db)
    repo.ensure_indexes()

    repo.upsert(_check("dgtcam:161041", "161041"))
    repo.upsert(_check("dgtcam:161042", "161042").model_copy(update={"status": "unavailable", "httpStatus": 404, "errorCode": "http_404", "checkMethod": "range_get"}))

    got = repo.list_by_camera_ids(["dgtcam:161041", "dgtcam:161042", "dgtcam:missing"])

    assert set(got.keys()) == {"dgtcam:161041", "dgtcam:161042"}
    assert got["dgtcam:161041"].status == "available"
    assert got["dgtcam:161042"].status == "unavailable"
    assert got["dgtcam:161042"].httpStatus == 404
    assert got["dgtcam:161042"].errorCode == "http_404"
    assert got["dgtcam:161042"].checkMethod == "range_get"

    assert repo.get_by_camera_id("dgtcam:missing") is None
    assert repo.list_by_camera_ids([]) == {}


def test_api_cameras_reads_persisted_mongo_image_checks(monkeypatch):
    client = mongomock.MongoClient()
    monkeypatch.setattr(mongo_module, "create_mongo_client", lambda uri: client)

    # Seed camera + persisted check directly in mongo repos (real repo path).
    db = client["nomecontroles_test"]
    cam_repo = MongoCameraRepository(db)
    cam_repo.ensure_indexes()
    cam_repo.upsert_cameras(CAM_SOURCE_KEY, [_camera("161041")])
    check_repo = MongoCameraImageCheckRepository(db)
    check_repo.ensure_indexes()
    check_repo.upsert(_check("dgtcam:161041", "161041", checked_at=datetime.now(timezone.utc)))

    app = create_app(_settings(DGT_CAMERA_IMAGE_PROBE_STALE_AFTER_SECONDS=86400))
    with TestClient(app) as http:
        res = http.get("/api/v1/cameras")
        assert res.status_code == 200
        item = res.json()["data"][0]
        assert item["id"] == "dgtcam:161041"
        assert item["imageAvailability"]["status"] == "available"
        assert item["imageAvailability"]["checkedAt"] is not None
        assert item["imageAvailability"]["checkMethod"] == "head"
        assert item["imageAvailability"]["httpStatus"] == 200
        assert item["imageAvailability"]["errorCode"] is None

        detail = http.get("/api/v1/cameras/dgtcam:161041")
        assert detail.status_code == 200
        detail_item = detail.json()["data"]
        assert detail_item["imageAvailability"]["status"] == "available"
        assert detail_item["imageAvailability"]["httpStatus"] == 200


def test_mongo_camera_image_check_d3a_atomic_same_hash_and_different_hash():
    db = mongomock.MongoClient().db
    repo = MongoCameraImageCheckRepository(db)
    repo.ensure_indexes()

    base = CameraImageCheck(
        cameraId="dgtcam:161041",
        sourceId="161041",
        imageUrl="https://etraffic.dgt.es/camarasEtraffic/161041.jpg",
        status="available",
        checkedAt=datetime(2026, 12, 22, 10, 0, tzinfo=timezone.utc),
        checkMethod="get",
        httpStatus=200,
        contentType="image/jpeg",
    )

    repo.apply_probe_observation(base, fingerprint_enabled=True, fingerprint_computed=True, content_sha256="aaa", content_bytes=100, content_checked_at=base.checkedAt)
    got = repo.get_by_camera_id("dgtcam:161041")
    assert got.contentSha256 == "aaa"
    assert got.consecutiveSameContentCount == 1
    assert got.lastDifferentContentAt is None

    repo.apply_probe_observation(base.model_copy(update={"checkedAt": datetime(2026, 12, 22, 10, 30, tzinfo=timezone.utc)}), fingerprint_enabled=True, fingerprint_computed=True, content_sha256="aaa", content_bytes=100, content_checked_at=datetime(2026, 12, 22, 10, 30, tzinfo=timezone.utc))
    got = repo.get_by_camera_id("dgtcam:161041")
    assert got.consecutiveSameContentCount == 2
    assert got.lastDifferentContentAt is None

    repo.apply_probe_observation(base.model_copy(update={"checkedAt": datetime(2026, 12, 22, 11, 0, tzinfo=timezone.utc)}), fingerprint_enabled=True, fingerprint_computed=True, content_sha256="bbb", content_bytes=120, content_checked_at=datetime(2026, 12, 22, 11, 0, tzinfo=timezone.utc))
    got = repo.get_by_camera_id("dgtcam:161041")
    assert got.contentSha256 == "bbb"
    assert got.consecutiveSameContentCount == 1
    assert got.lastDifferentContentAt == datetime(2026, 12, 22, 11, 0, tzinfo=timezone.utc)


def test_mongo_camera_image_check_d3a_failure_preserves_previous_fingerprint():
    db = mongomock.MongoClient().db
    repo = MongoCameraImageCheckRepository(db)
    repo.ensure_indexes()
    ok = CameraImageCheck(cameraId="dgtcam:161041", sourceId="161041", imageUrl="https://etraffic.dgt.es/camarasEtraffic/161041.jpg", status="available", checkedAt=datetime(2026,12,22,10,0,tzinfo=timezone.utc), checkMethod="get", httpStatus=200, contentType="image/jpeg")
    repo.apply_probe_observation(ok, fingerprint_enabled=True, fingerprint_computed=True, content_sha256="aaa", content_bytes=100, content_checked_at=ok.checkedAt)

    fail = ok.model_copy(update={"status": "unavailable", "errorCode": "http_404", "httpStatus": 404, "checkedAt": datetime(2026,12,22,10,30,tzinfo=timezone.utc)})
    repo.apply_probe_observation(fail, fingerprint_enabled=True, fingerprint_computed=False, content_error_code="not_available", content_checked_at=fail.checkedAt)
    got = repo.get_by_camera_id("dgtcam:161041")
    assert got.status == "unavailable"  # D2 updated
    assert got.errorCode == "http_404"
    assert got.contentSha256 == "aaa"     # D3a preserved
    assert got.consecutiveSameContentCount == 1
    assert got.contentErrorCode == "not_available"


def test_mongo_old_doc_without_d3a_fields_is_compatible():
    db = mongomock.MongoClient().db
    # simulate old doc without D3a fields
    db["camera_image_checks"].insert_one({
        "cameraId": "dgtcam:old",
        "sourceId": "old",
        "imageUrl": "https://etraffic.dgt.es/camarasEtraffic/old.jpg",
        "status": "available",
        "checkedAt": datetime(2026, 12, 22, 9, 0, tzinfo=timezone.utc),
        "checkMethod": "head",
        "httpStatus": 200,
        "contentType": "image/jpeg",
    })
    repo = MongoCameraImageCheckRepository(db)
    got = repo.get_by_camera_id("dgtcam:old")
    assert got is not None
    assert got.contentSha256 is None
    assert got.consecutiveSameContentCount is None
