import { describe, expect, it } from "vitest";

import { dedupeSpeedControlMarkers, getSpeedControlMarkerPoint } from "./speed-control-geo";
import { nearbySpeedControls } from "./geo";
import { formatSpeedControlKind, normalizeLiveSpeedControl } from "./speed-controls";
import type { SpeedControl } from "@/types/traffic";

function makeControl(overrides: Partial<SpeedControl> = {}): SpeedControl {
  return {
    id: "dgrad:test1",
    kind: "fixed",
    name: "A-2 · km 202,3",
    road: "A-2",
    kilometerPoint: 202.33,
    province: "Zaragoza",
    direction: "sentido Zaragoza",
    geometry: { type: "Point", coordinates: [-1.94488, 41.30326] },
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    ...overrides,
  };
}

describe("getSpeedControlMarkerPoint", () => {
  it("places fixed cabins at their device point", () => {
    const p = getSpeedControlMarkerPoint(makeControl());
    expect(p).toMatchObject({ lng: -1.94488, lat: 41.30326 });
  });

  it("places controlled stretches at the segment midpoint", () => {
    const p = getSpeedControlMarkerPoint(
      makeControl({
        id: "dgrad:sec",
        kind: "section",
        geometry: { type: "LineString", coordinates: [[0, 40], [2, 40]] },
      }),
    );
    expect(p?.lng).toBeCloseTo(1, 5);
    expect(p?.lat).toBeCloseTo(40, 5);
  });

  it("returns null without valid geometry (never invents a position)", () => {
    expect(getSpeedControlMarkerPoint(makeControl({ geometry: null }))).toBeNull();
    expect(
      getSpeedControlMarkerPoint(makeControl({ geometry: { type: "Point", coordinates: [999, 999] } })),
    ).toBeNull();
  });

  it("dedupes repeated ids", () => {
    const pts = dedupeSpeedControlMarkers([makeControl(), makeControl()]);
    expect(pts).toHaveLength(1);
  });
});

describe("speed-control labels", () => {
  it("distinguishes cabins from stretches without claiming active radars", () => {
    expect(formatSpeedControlKind("fixed")).toMatch(/cabina/i);
    expect(formatSpeedControlKind("fixed")).not.toMatch(/activo/i);
    expect(formatSpeedControlKind("section")).toMatch(/tramo/i);
    expect(formatSpeedControlKind("weird")).toBe("Control publicado");
  });

  it("normalizes backend records preserving province and kind", () => {
    const c = normalizeLiveSpeedControl(makeControl({ province: null }));
    expect(c.kind).toBe("fixed");
    expect(c.province).toBeNull();
  });
});

describe("nearbySpeedControls", () => {
  it("returns controls within radius sorted by distance, excluding geometry-less", () => {
    const mk = (id: string, lng: number, lat: number): SpeedControl => ({
      id,
      kind: "fixed",
      name: id,
      road: "A-2",
      province: "Zaragoza",
      geometry: { type: "Point", coordinates: [lng, lat] },
      source: { name: "DGT", kind: "official" },
      freshness: "live",
    });
    const controls = [
      mk("far", -1.0, 41.0),
      mk("near", -1.94488, 41.30326),
      { ...mk("nogeo", 0, 0), geometry: null },
    ];
    const res = nearbySpeedControls(controls, { lat: 41.30326, lng: -1.94488 }, 5000);
    expect(res.map((r) => r.control.id)).toEqual(["near"]);
    expect(res[0].distanceM).toBe(0);
  });
});
