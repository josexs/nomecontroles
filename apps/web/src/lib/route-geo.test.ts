import { describe, expect, it } from "vitest";

import {
  corridorMatches,
  distanceToRouteM,
  pointToSegmentDistanceM,
  polylineMidpoint,
  routeBoundingBox,
  ROUTE_CORRIDOR_M,
} from "./route-geo";
import { haversineMeters } from "./geo";

describe("pointToSegmentDistanceM", () => {
  // Segment along longitude at lat 40: from (lng 0, lat 40) to (lng 0.02, lat 40).
  it("measures on-segment (zero) and perpendicular distance", () => {
    expect(pointToSegmentDistanceM({ lat: 40, lng: 0.01 }, [0, 40], [0.02, 40])).toBeCloseTo(0, 6);
    // 0.01 degrees latitude ≈ 1112 m north of the segment.
    const d = pointToSegmentDistanceM({ lat: 40.01, lng: 0.01 }, [0, 40], [0.02, 40]);
    expect(d).not.toBeNull();
    expect(d as number).toBeGreaterThan(1000);
    expect(d as number).toBeLessThan(1200);
  });

  it("clamps to segment endpoints", () => {
    // Past the eastern end: distance equals the haversine to the endpoint.
    const d = pointToSegmentDistanceM({ lat: 40, lng: 1 }, [0, 40], [0.02, 40]);
    const expected = haversineMeters({ lat: 40, lng: 1 }, { lat: 40, lng: 0.02 });
    // Equirectangular approximation: sub-meter agreement over ~83 km is plenty.
    expect(d).toBeCloseTo(expected as number, 0);
  });

  it("returns null on invalid input (never invents distances)", () => {
    expect(pointToSegmentDistanceM({ lat: NaN, lng: 0 }, [0, 0], [1, 1])).toBeNull();
    expect(distanceToRouteM({ lat: 40, lng: 0 }, [])).toBeNull();
    expect(distanceToRouteM({ lat: 40, lng: 0 }, [[0, 40]])).toBeNull();
  });
});

describe("corridorMatches", () => {
  const route: Array<[number, number]> = [[-3.7, 40.4], [-2.0, 40.0], [-0.37, 39.46]];
  const pt = (lng: number, lat: number) => ({ lng, lat });

  it("keeps items near the route, sorted by distance, excluding the rest", () => {
    const items = [
      { id: "on", p: pt(-2.0, 40.0) },
      { id: "near", p: pt(-2.0, 40.02) },
      { id: "far", p: pt(-2.0, 41.0) },
    ];
    const res = corridorMatches(items, (i) => i.p, route, 5000);
    expect(res.map((r) => r.item.id)).toEqual(["on", "near"]);
    expect(res[0].distanceM).toBeLessThanOrEqual(res[1].distanceM);
    expect(res[1].distanceM).toBeLessThanOrEqual(5000);
  });

  it("excludes items without valid coordinates (no false positives)", () => {
    const items = [{ id: "nogeo", p: null as unknown as { lng: number; lat: number } }];
    expect(corridorMatches(items, (i) => i.p, route)).toEqual([]);
  });

  it("returns empty on degenerate routes or negative radius", () => {
    const items = [{ id: "a", p: pt(-2, 40) }];
    expect(corridorMatches(items, (i) => i.p, [])).toEqual([]);
    expect(corridorMatches(items, (i) => i.p, route, -1)).toEqual([]);
  });

  it("separates categories by construction (one list per source)", () => {
    // Each catalogue is filtered independently; this pins the default radius.
    expect(ROUTE_CORRIDOR_M).toBe(5000);
  });
});

describe("routeBoundingBox and polylineMidpoint", () => {
  it("pads the bounding box and rejects empty inputs", () => {
    expect(routeBoundingBox([], 5000)).toBeNull();
    const box = routeBoundingBox([[-3.7, 40.4], [-0.37, 39.46]], 5000);
    expect(box).not.toBeNull();
    expect(box!.minLng).toBeLessThan(-3.7);
    expect(box!.maxLng).toBeGreaterThan(-0.37);
  });

  it("midpoints degenerate lines safely", () => {
    expect(polylineMidpoint([])).toBeNull();
    expect(polylineMidpoint([[-1, 41]])).toEqual({ lng: -1, lat: 41 });
  });
});

describe("buildCorridor availability", () => {
  const route: Array<[number, number]> = [[-3.7, 40.4], [-2.0, 40.0], [-0.37, 39.46]];
  const pt = (lng: number, lat: number) => ({ lng, lat });
  const getPoint = (i: { p: { lng: number; lat: number } | null }) => i.p;

  it("live complete catalogue: available, not partial, matches computed", async () => {
    const { buildCorridor } = await import("./route-geo");
    const res = buildCorridor(
      { items: [{ p: pt(-2, 40) }], mode: "live", isDemoFallback: false, total: 1 },
      route,
      getPoint,
    );
    expect(res.availability).toEqual({ available: true, partial: false, truncated: false, error: undefined, total: 1 });
    expect(res.matches).toHaveLength(1);
  });

  it("truncated catalogue (safety cap): available but partial, counts kept distinct", async () => {
    const { buildCorridor } = await import("./route-geo");
    const res = buildCorridor(
      { items: [{ p: pt(-2, 40) }], mode: "live", isDemoFallback: false, isTruncated: true, total: 8846 },
      route,
      getPoint,
    );
    expect(res.availability.available).toBe(true);
    expect(res.availability.partial).toBe(true);
    expect(res.availability.truncated).toBe(true);
    expect(res.availability.total).toBe(8846);
    expect(res.matches).toHaveLength(1);
  });

  it("paged failure: available but partial with the original error", async () => {
    const { buildCorridor } = await import("./route-geo");
    const res = buildCorridor(
      { items: [{ p: pt(-2, 40) }], mode: "live", isDemoFallback: false, isPartial: true, isTruncated: true, apiError: "paged outage", total: 737 },
      route,
      getPoint,
    );
    expect(res.availability.available).toBe(true);
    expect(res.availability.partial).toBe(true);
    expect(res.availability.error).toContain("paged outage");
  });

  it("demo-fallback fixtures are never official context (no fixtures leak)", async () => {
    const { buildCorridor } = await import("./route-geo");
    const fixture = { p: pt(-2, 40) };
    const res = buildCorridor(
      { items: [fixture, fixture], mode: "demo-fallback", isDemoFallback: true, apiError: "connect ECONNREFUSED", total: 0 },
      route,
      getPoint,
    );
    expect(res.availability.available).toBe(false);
    expect(res.matches).toEqual([]);
    expect(res.availability.error).toContain("ECONNREFUSED");
  });

  it("unavailable catalogue never reads as an empty proof", async () => {
    const { buildCorridor } = await import("./route-geo");
    const res = buildCorridor(
      { items: [], mode: "demo-fallback", isDemoFallback: true, apiError: "down", total: 0 },
      route,
      getPoint,
    );
    expect(res.availability).toEqual({ available: false, partial: false, truncated: false, error: "down", total: 0 });
  });

  it("mixed states stay independent per catalogue", async () => {
    const { buildCorridor } = await import("./route-geo");
    const live = buildCorridor({ items: [{ p: pt(-2, 40) }], mode: "live", isDemoFallback: false, total: 1 }, route, getPoint);
    const down = buildCorridor({ items: [{ p: pt(-2, 40) }], mode: "demo-fallback", isDemoFallback: true, total: 0 }, route, getPoint);
    expect(live.availability.available).toBe(true);
    expect(live.matches).toHaveLength(1);
    expect(down.availability.available).toBe(false);
    expect(down.matches).toEqual([]);
  });
});
