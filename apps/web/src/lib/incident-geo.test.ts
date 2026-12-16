import { describe, it, expect } from "vitest";
import { getIncidentMarkerPoint, dedupeIncidentMarkers, midpointOfLineString } from "./incident-geo";
import type { Incident } from "@/types/traffic";

function makeIncident(overrides: Partial<Incident>): Incident {
  return {
    id: "i1",
    road: "A-6",
    title: "Test",
    description: "",
    location: "Madrid",
    province: "Madrid",
    severity: "moderate",
    status: "active",
    category: "congestion",
    reportedAt: null,
    updatedAt: null,
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    ...overrides,
  };
}

describe("getIncidentMarkerPoint", () => {
  it("returns point for Point geometry", () => {
    const p = getIncidentMarkerPoint(makeIncident({ geometry: { type: "Point", coordinates: [-3.7, 40.4] } }));
    expect(p).not.toBeNull();
    expect(p?.lng).toBe(-3.7);
    expect(p?.lat).toBe(40.4);
  });

  it("returns midpoint for LineString geometry", () => {
    const p = getIncidentMarkerPoint(
      makeIncident({ geometry: { type: "LineString", coordinates: [[-3.0, 40.0], [-3.2, 40.2], [-3.4, 40.4]] } }),
    );
    expect(p).not.toBeNull();
    // Near-uniform segments: the length-based midpoint lands essentially on
    // the middle vertex (tiny equirectangular latitude correction aside).
    expect(p?.lng).toBeCloseTo(-3.2, 3);
    expect(p?.lat).toBeCloseTo(40.2, 3);
  });

  it("returns null when geometry is missing", () => {
    expect(getIncidentMarkerPoint(makeIncident({ geometry: null }))).toBeNull();
    expect(getIncidentMarkerPoint(makeIncident({}))).toBeNull();
  });

  it("returns null for invalid coordinates", () => {
    expect(getIncidentMarkerPoint(makeIncident({ geometry: { type: "Point", coordinates: ["x", "y"] as unknown as number[] } }))).toBeNull();
    expect(getIncidentMarkerPoint(makeIncident({ geometry: { type: "Point", coordinates: [999, 40] } }))).toBeNull();
  });
});

describe("midpointOfLineString", () => {
  it("two points: true halfway point, not a vertex", () => {
    // Uneven spacing would also matter here: the midpoint of a 2-point
    // segment is its center regardless of orientation.
    expect(midpointOfLineString([[0, 40], [4, 40]])).toEqual([2, 40]);
    const mid = midpointOfLineString([[-1.1, 41.7], [-1.11, 41.75]]);
    expect(mid?.[0]).toBeCloseTo(-1.105, 9);
    expect(mid?.[1]).toBeCloseTo(41.725, 9);
  });

  it("several uneven segments: midpoint by length, not by vertex index", () => {
    // First segment ~10x longer than the second: the middle vertex ([10,0])
    // is NOT the answer; the true midpoint lies on the long segment.
    const mid = midpointOfLineString([[0, 40], [10, 40], [11, 40]]);
    expect(mid).not.toBeNull();
    // Total length ~11 units (degrees), half ~5.5 along the first segment.
    expect(mid![0]).toBeCloseTo(5.5, 5);
    expect(mid![1]).toBe(40);
  });

  it("rejects lines with invalid coordinates", () => {
    expect(midpointOfLineString([[0, 40], ["x", 40]])).toBeNull();
    expect(midpointOfLineString([[0, 40], [999, 40]])).toBeNull();
    expect(midpointOfLineString([[0, 40], [1, 91]])).toBeNull();
  });

  it("rejects empty lines", () => {
    expect(midpointOfLineString([])).toBeNull();
    expect(midpointOfLineString(null)).toBeNull();
    expect(midpointOfLineString("nope")).toBeNull();
  });

  it("single-vertex line yields that vertex", () => {
    expect(midpointOfLineString([[2.5, 41.2]])).toEqual([2.5, 41.2]);
  });

  it("fully degenerate line yields its (valid) vertex", () => {
    expect(midpointOfLineString([[1, 41], [1, 41], [1, 41]])).toEqual([1, 41]);
  });

  it("getIncidentMarkerPoint uses the length-based midpoint", () => {
    const p = getIncidentMarkerPoint(
      makeIncident({ geometry: { type: "LineString", coordinates: [[0, 40], [10, 40], [11, 40]] } }),
    );
    expect(p?.lng).toBeCloseTo(5.5, 5);
    expect(p?.lat).toBe(40);
  });
});

describe("dedupeIncidentMarkers", () => {
  it("dedupes by id and skips invalid geometry", () => {
    const incidents = [
      makeIncident({ id: "a", geometry: { type: "Point", coordinates: [-3.7, 40.4] } }),
      makeIncident({ id: "a", geometry: { type: "Point", coordinates: [-3.7, 40.4] } }),
      makeIncident({ id: "b", geometry: null }),
      makeIncident({ id: "c", geometry: { type: "LineString", coordinates: [[-1, 41], [-2, 42]] } }),
    ];
    const res = dedupeIncidentMarkers(incidents);
    expect(res.map((r) => r.id)).toEqual(["a", "c"]);
  });
});
