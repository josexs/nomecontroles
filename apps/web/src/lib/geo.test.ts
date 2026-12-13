import { describe, expect, it } from "vitest";

import {
  accuracyRing,
  formatDistance,
  haversineMeters,
  nearbyCameras,
  nearbyIncidents,
  zoneCenterFromCameras,
  type GeoPoint,
} from "./geo";
import { requestGeolocation, type GeoProvider, type GeoRequestError } from "./geolocation";
import type { Camera, Incident } from "@/types/traffic";

const MADRID: GeoPoint = { lat: 40.4168, lng: -3.7038 };

function incident(id: string, geometry: Incident["geometry"], over: Partial<Incident> = {}): Incident {
  return {
    id,
    road: "A-6",
    title: `t-${id}`,
    description: "",
    location: "",
    province: "Madrid",
    severity: "moderate",
    status: "active",
    category: "works",
    reportedAt: null,
    updatedAt: null,
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    geometry,
    ...over,
  };
}

describe("haversineMeters", () => {
  it("matches known reference distances", () => {
    // 1 degree of latitude ~= 111.195 km by definition (R = 6371000 m).
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111194.9, 0);
    expect(haversineMeters({ lat: 40, lng: -3 }, { lat: 41, lng: -3 })).toBeCloseTo(111194.9, 0);
    expect(haversineMeters(MADRID, MADRID)).toBe(0);
    // Madrid-Barcelona sanity band (great-circle ~504 km).
    const bc = haversineMeters(MADRID, { lat: 41.3874, lng: 2.1686 });
    expect(bc).not.toBeNull();
    expect(bc!).toBeGreaterThan(500000);
    expect(bc!).toBeLessThan(510000);
  });

  it("returns null for invalid coordinates", () => {
    expect(haversineMeters({ lat: NaN, lng: 0 }, MADRID)).toBeNull();
    expect(haversineMeters({ lat: 91, lng: 0 }, MADRID)).toBeNull();
    expect(haversineMeters(MADRID, { lat: 40, lng: 181 })).toBeNull();
  });
});

describe("nearbyIncidents", () => {
  it("includes Point incidents inside the radius, excludes outside", () => {
    const items = [
      incident("in", { type: "Point", coordinates: [-3.7, 40.42] }), // ~400 m norte
      incident("out", { type: "Point", coordinates: [-3.7, 40.5] }), // ~9 km norte
    ];
    const near = nearbyIncidents(items, MADRID, 1000);
    expect(near.map((n) => n.incident.id)).toEqual(["in"]);
    expect(near[0].distanceM).toBeGreaterThan(0);
    expect(near[0].distanceM).toBeLessThanOrEqual(1000);
  });

  it("a LineString measures from its representative midpoint", () => {
    // Segmento norte-sur pasando por Madrid: el punto medio cae cerca.
    const items = [
      incident("seg", { type: "LineString", coordinates: [[-3.7038, 40.3], [-3.7038, 40.5]] }),
    ];
    const near = nearbyIncidents(items, MADRID, 5000);
    expect(near.map((n) => n.incident.id)).toEqual(["seg"]);
    // Punto medio ~= (40.4) -> ~1.9 km al sur del centro de Madrid.
    expect(near[0].distanceM).toBeGreaterThan(1000);
    expect(near[0].distanceM).toBeLessThan(5000);
  });

  it("exact boundary counts as inside; just beyond counts as outside", () => {
    // Floating point makes a bit-exact 1000 m unrepresentable; use points
    // an epsilon inside/outside to prove the <= boundary semantics.
    const mToLng = (m: number) => (m * 180) / (Math.PI * 6371000);
    const inner = incident("in", { type: "Point", coordinates: [mToLng(1000 * (1 - 1e-9)), 0] });
    const outer = incident("out", { type: "Point", coordinates: [mToLng(1000 * (1 + 1e-9)), 0] });
    expect(nearbyIncidents([inner], { lat: 0, lng: 0 }, 1000).map((n) => n.incident.id)).toEqual(["in"]);
    expect(nearbyIncidents([outer], { lat: 0, lng: 0 }, 1000)).toEqual([]);
  });

  it("excludes records without valid geometry without inventing distances", () => {
    const items = [
      incident("nogeom", null),
      incident("badgeom", { type: "Point", coordinates: [999, 999] }),
    ];
    expect(nearbyIncidents(items, MADRID, 50000)).toEqual([]);
  });

  it("sorts ascending by distance", () => {
    const items = [
      incident("far", { type: "Point", coordinates: [-3.7038, 40.45] }),
      incident("near", { type: "Point", coordinates: [-3.7038, 40.42] }),
    ];
    const near = nearbyIncidents(items, MADRID, 50000);
    expect(near.map((n) => n.incident.id)).toEqual(["near", "far"]);
  });

  it("empty input and invalid centers yield empty results", () => {
    expect(nearbyIncidents([], MADRID, 1000)).toEqual([]);
    expect(nearbyIncidents([incident("a", { type: "Point", coordinates: [0, 0] })], { lat: NaN, lng: 0 }, 1000)).toEqual([]);
  });
});

describe("nearbyCameras", () => {
  it("uses real coordinates, sorts and excludes invalid ones", () => {
    const cam = (id: string, coords: unknown, province = "Madrid"): Camera =>
      ({ id, name: id, road: "A-6", province, status: "unknown", geometry: coords ? { type: "Point", coordinates: coords } : null, updatedAt: "", source: { name: "DGT", kind: "official" }, freshness: "live" }) as Camera;
    const items = [
      cam("far", [-3.7038, 40.5]),
      cam("near", [-3.7038, 40.42]),
      cam("nogeom", null),
    ];
    const near = nearbyCameras(items, MADRID, 50000);
    expect(near.map((n) => n.camera.id)).toEqual(["near", "far"]);
  });
});

describe("formatDistance", () => {
  it("formats meters and kilometers in Spanish", () => {
    expect(formatDistance(850)).toBe("850 m");
    expect(formatDistance(3200)).toBe("3,2 km");
    expect(formatDistance(-1)).toBe("—");
  });
});

describe("accuracyRing", () => {
  it("builds a closed ring around the center", () => {
    const ring = accuracyRing(MADRID, 100);
    expect(ring.length).toBeGreaterThan(8);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    // Radius sanity: first vertex ~100 m east of the center.
    const dLng = Math.abs(ring[0][0] - MADRID.lng);
    expect(dLng * 111194.9 * Math.cos((MADRID.lat * Math.PI) / 180)).toBeCloseTo(100, 0);
  });

  it("rejects invalid input", () => {
    expect(accuracyRing({ lat: NaN, lng: 0 }, 100)).toEqual([]);
    expect(accuracyRing(MADRID, 0)).toEqual([]);
  });
});

describe("zoneCenterFromCameras", () => {
  const cam = (id: string, province: string, coords: [number, number] | null): Camera =>
    ({ id, name: id, road: "A-1", province, status: "unknown", geometry: coords ? { type: "Point", coordinates: coords } : null, updatedAt: "", source: { name: "DGT", kind: "official" }, freshness: "live" }) as Camera;

  it("averages real points of the province (case-insensitive)", () => {
    const items = [cam("a", "BURGOS", [0, 40]), cam("b", "burgos", [0, 42]), cam("c", "Madrid", [9, 9]), cam("d", "BURGOS", null)];
    const z = zoneCenterFromCameras(items, "Burgos");
    expect(z).toEqual({ lat: 41, lng: 0, count: 2 });
  });

  it("returns null without points", () => {
    expect(zoneCenterFromCameras([], "Burgos")).toBeNull();
    expect(zoneCenterFromCameras([cam("a", "Madrid", [0, 0])], "Burgos")).toBeNull();
    expect(zoneCenterFromCameras([cam("a", "Madrid", [0, 0])], "")).toBeNull();
  });
});

describe("requestGeolocation", () => {
  const okFix = { coords: { latitude: 40.41, longitude: -3.7, accuracy: 25 } };

  it("resolves with validated coordinates", async () => {
    const provider: GeoProvider = {
      getCurrentPosition: (ok) => ok(okFix),
    };
    await expect(requestGeolocation(10000, provider)).resolves.toEqual({ lat: 40.41, lng: -3.7, accuracy: 25 });
  });

  it("rejects invalid coordinates instead of returning them", async () => {
    const provider: GeoProvider = {
      getCurrentPosition: (ok) =>
        ok({ coords: { latitude: 999, longitude: 0, accuracy: 10 } }),
    };
    const err = (await requestGeolocation(10000, provider).then(
      () => null,
      (e) => e as GeoRequestError,
    )) as GeoRequestError | null;
    expect(err?.kind).toBe("invalid-fix");
  });

  it("maps denial to denied and other failures to unavailable", async () => {
    const deniedProvider: GeoProvider = {
      getCurrentPosition: (_ok, fail) => fail({ code: 1, message: "denied" }),
    };
    const denied = (await requestGeolocation(10000, deniedProvider).then(
      () => null,
      (e) => e as GeoRequestError,
    )) as GeoRequestError | null;
    expect(denied?.kind).toBe("denied");

    const unavProvider: GeoProvider = {
      getCurrentPosition: (_ok, fail) => fail({ code: 2, message: "unavailable" }),
    };
    const unav = (await requestGeolocation(10000, unavProvider).then(
      () => null,
      (e) => e as GeoRequestError,
    )) as GeoRequestError | null;
    expect(unav?.kind).toBe("unavailable");

    const timeoutProvider: GeoProvider = {
      getCurrentPosition: (_ok, fail) => fail({ code: 3, message: "timeout" }),
    };
    const timeout = (await requestGeolocation(10000, timeoutProvider).then(
      () => null,
      (e) => e as GeoRequestError,
    )) as GeoRequestError | null;
    expect(timeout?.kind).toBe("timeout");
  });

  it("reports unsupported when no provider exists", async () => {
    const err = (await requestGeolocation(10000, null).then(
      () => null,
      (e) => e as GeoRequestError,
    )) as GeoRequestError | null;
    expect(err?.kind).toBe("unsupported");
  });
});
