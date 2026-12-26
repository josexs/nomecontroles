from __future__ import annotations

from nomecontroles_api.repositories.mongo import MongoTrafficPointRepository


class FakeCursor:
    def sort(self, *a, **k):
        return self
    def skip(self, *a, **k):
        return self
    def limit(self, *a, **k):
        return []


class FakeCollection:
    def __init__(self):
        self.last_query = None
    def find(self, query):
        self.last_query = query
        return FakeCursor()
    def count_documents(self, query):
        self.last_query = query
        return 0


def test_mongo_bbox_uses_geojson_polygon_for_2dsphere():
    repo = object.__new__(MongoTrafficPointRepository)
    repo.col = FakeCollection()
    repo.list_traffic_points(bbox=(-3.8, 40.3, -3.6, 40.5), limit=10, offset=0)
    q = repo.col.last_query
    assert "$geoWithin" in q["geometry"]
    geom = q["geometry"]["$geoWithin"]["$geometry"]
    assert geom["type"] == "Polygon"
    coords = geom["coordinates"][0]
    assert coords[0] == [-3.8, 40.3]
    assert coords[-1] == [-3.8, 40.3]
    assert len(coords) == 5
