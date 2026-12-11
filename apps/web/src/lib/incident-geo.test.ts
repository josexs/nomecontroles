import { describe, it, expect } from "vitest";
import { getIncidentMarkerPoint, dedupeIncidentMarkers } from "./incident-geo";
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
    expect(p?.lng).toBe(-3.2);
    expect(p?.lat).toBe(40.2);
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
