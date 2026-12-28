import { describe, expect, it } from "vitest";
import { buildSpeedControlsHref, detectPossibleSpeedControlDuplicates, normalizeLiveSpeedControl } from "./speed-controls";
import type { SpeedControl } from "@/types/traffic";

function fixed(id: string, overrides: Partial<SpeedControl> = {}): SpeedControl {
  return {
    id,
    kind: "fixed",
    name: "A-1 · km 14,6",
    road: "A-1",
    province: "Madrid",
    geometry: undefined,
    source: { name: "DGT (NAP DATEX2 radares fijos y tramos)", kind: "official" },
    freshness: "live",
    ...overrides,
  } as SpeedControl;
}

function section(id: string, overrides: Partial<SpeedControl> = {}): SpeedControl {
  return {
    id,
    kind: "section",
    name: "A-2 · tramo km 10,0–12,0",
    road: "A-2",
    province: "Madrid",
    geometry: { type: "LineString" as const, coordinates: [[-3.7, 40.4], [-3.6, 40.5]] },
    source: { name: "DGT (NAP DATEX2 radares fijos y tramos)", kind: "official" },
    freshness: "live",
    ...overrides,
  } as SpeedControl;
}

describe("normalizeLiveSpeedControl", () => {
  it("uses the numeric kilometre field as the single rounding source in display names", () => {
    const control = normalizeLiveSpeedControl(fixed("c1", { name: "A-2 · km 272,9", kilometerPoint: 272.95 }));
    expect(control.name).toBe("A-2 · km 273,0");
  });

  it("uses both numeric endpoints as the rounding source in section names", () => {
    const control = normalizeLiveSpeedControl(section("s1", {
      name: "A-397 · tramo km 28,0–30,1",
      kilometerPoint: 28.02,
      kilometerPointEnd: 30.04,
    }));
    expect(control.name).toBe("A-397 · tramo km 28,0–30,0");
  });
});

describe("detectPossibleSpeedControlDuplicates", () => {
  it("does not flag valid Point geometry", () => {
    const a = fixed("c1", { geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] } });
    const b = fixed("c2", { geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] } });
    const r = detectPossibleSpeedControlDuplicates([a, b]);
    expect(r.groups).toBe(0);
  });

  it("does not flag valid LineString geometry", () => {
    const r = detectPossibleSpeedControlDuplicates([section("s1"), section("s2")]);
    expect(r.groups).toBe(0);
  });

  it("does not flag valid LineString with multiple points", () => {
    const a = section("s1", { geometry: { type: "LineString" as const, coordinates: [[-3.7, 40.4], [-3.65, 40.45], [-3.6, 40.5]] } });
    const b = section("s2", { geometry: { type: "LineString" as const, coordinates: [[-3.7, 40.4], [-3.65, 40.45], [-3.6, 40.5]] } });
    const r = detectPossibleSpeedControlDuplicates([a, b]);
    expect(r.groups).toBe(0);
  });

  it("flags missing geometry when other criteria match (candidates, not deletion)", () => {
    const r = detectPossibleSpeedControlDuplicates([fixed("c1"), fixed("c2")]);
    expect(r.groups).toBe(1);
    expect(r.records).toBe(2);
  });

  it("treats malformed geometry as no-coords", () => {
    const a = fixed("c1", { geometry: { type: "Point", coordinates: ["x", "y"] } as unknown as import("@/types/traffic").GeoJSONGeometry });
    const b = fixed("c2", { geometry: { type: "LineString", coordinates: [[999, 999]] } as unknown as import("@/types/traffic").GeoJSONGeometry });
    const r = detectPossibleSpeedControlDuplicates([a, b]);
    expect(r.groups).toBe(1);
  });

  it("does not create a group when ID is missing", () => {
    const a = fixed("", { id: "" });
    const b = fixed("c2");
    const r = detectPossibleSpeedControlDuplicates([a, b]);
    expect(r.groups).toBe(0);
  });

  it("does not inflate group when IDs are repeated", () => {
    const a = fixed("c1");
    const r = detectPossibleSpeedControlDuplicates([a, { ...a }]);
    expect(r.groups).toBe(0);
    expect(r.records).toBe(0);
  });

  it("detects candidates only for distinct IDs with same kind/road/name and no coords", () => {
    const a = fixed("c1");
    const b = fixed("c2");
    const c = fixed("c3", { name: "A-1 · km 15,0" });
    const d = fixed("c4", { kind: "section" });
    const r = detectPossibleSpeedControlDuplicates([a, b, c, d]);
    expect(r.groups).toBe(1);
    expect(r.records).toBe(2);
    expect(r.byId["c1"]).toBeTruthy();
    expect(r.byId["c3"]).toBeUndefined();
  });
});

describe("speed controls pagination links", () => {
  it("preserves filters and selection while increasing the visible limit", () => {
    const href = buildSpeedControlsHref(
      { q: "A-6", road: "A-6", province: "Madrid", kind: "section", selectedId: "dgrad:one", mostrar: "100" },
      { mostrar: "200" },
    );
    expect(href).toBe("/controles?q=A-6&carretera=A-6&provincia=Madrid&tipo=section&control=dgrad%3Aone&mostrar=200");
  });
});
