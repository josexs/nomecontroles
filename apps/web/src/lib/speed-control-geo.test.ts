import { describe, expect, it } from "vitest";

import { dedupeSpeedControlMarkers, getSpeedControlMarkerPoint } from "./speed-control-geo";
import { nearbySpeedControls } from "./geo";
import {
  buildSpeedControlsHref,
  describeRadarsFreshness,
  formatSpeedControlKind,
  getRadarsSource,
  normalizeLiveSpeedControl,
} from "./speed-controls";
import type { SourceStatus } from "./api";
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
  it("labels fixed as radar fijo and section as tramo de velocidad media (no 'radar de tramo', no INVIVE)", () => {
    expect(formatSpeedControlKind("fixed")).toBe("Radar fijo");
    expect(formatSpeedControlKind("section")).toBe("Tramo de velocidad media");
    expect(formatSpeedControlKind("section").toLowerCase()).not.toMatch(/radar de tramo|invive/);
    expect(formatSpeedControlKind("fixed").toLowerCase()).not.toMatch(/control de tráfico|cabina/);
    expect(formatSpeedControlKind("weird")).toBe("Elemento publicado");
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

function status(sourceKey: string, freshness: SourceStatus["freshness"]): SourceStatus {
  return {
    sourceKey,
    name: sourceKey,
    kind: "official",
    url: "https://example.test",
    enabled: true,
    lastAttemptAt: null,
    lastSuccessAt: "2026-12-13T10:00:00Z",
    lastErrorAt: null,
    lastError: null,
    lastRecordCount: 1,
    lastDurationMs: 10,
    lastRunStatus: "ok",
    freshness,
    staleAfterSeconds: 300,
  };
}

describe("buildSpeedControlsHref", () => {
  it("preserves search, road, province, kind and selection with page param names", () => {
    const href = buildSpeedControlsHref(
      { q: "A-2", road: "A-2", province: "Zaragoza", kind: "fixed", selectedId: "dgrad:x" },
      { control: "dgrad:y" },
    );
    expect(href).toContain("q=A-2");
    expect(href).toContain("carretera=A-2");
    expect(href).toContain("provincia=Zaragoza");
    expect(href).toContain("tipo=fixed");
    expect(href).toContain("control=dgrad%3Ay");
    expect(href).not.toContain("road=");
    expect(href).not.toContain("province=");
  });

  it("drops empty values and returns the bare path when nothing is set", () => {
    expect(buildSpeedControlsHref({ q: "", road: "", province: "", kind: "", selectedId: "" })).toBe("/controles");
    const href = buildSpeedControlsHref({ q: "Z-40", road: "", province: "", kind: "section", selectedId: "" });
    expect(href).toBe("/controles?q=Z-40&tipo=section");
  });
});

describe("radars freshness attribution", () => {
  it("never borrows another source when dgt_radars_v1 is absent", () => {
    const sources = [status("dgt_incidents_v37", "live"), status("dgt_cameras_v37", "live")];
    expect(getRadarsSource(sources)).toBeUndefined();
    // End to end: live incidents/cameras must not read as an updated catalogue.
    expect(describeRadarsFreshness(getRadarsSource(sources)).label).toBe("Estado de fuente no disponible");
    expect(describeRadarsFreshness(getRadarsSource(sources)).live).toBe(false);
  });

  it("reports exclusively from dgt_radars_v1", () => {
    expect(describeRadarsFreshness(status("dgt_radars_v1", "live"))).toEqual({ label: "Actualizada", live: true, stale: false });
    expect(describeRadarsFreshness(status("dgt_radars_v1", "stale"))).toEqual({ label: "Desactualizada", live: false, stale: true });
    expect(describeRadarsFreshness(status("dgt_radars_v1", "unavailable")).label).toBe("Estado de fuente no disponible");
    expect(describeRadarsFreshness(undefined).label).toBe("Estado de fuente no disponible");
  });
});
