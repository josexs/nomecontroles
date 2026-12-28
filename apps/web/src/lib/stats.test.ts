import { describe, expect, it } from "vitest";
import { computeTrafficStats, dedupeById, distribution, topN, uniqueCount, labelCategory, labelSeverity } from "@/lib/stats";
import type { Incident, Camera, SpeedControl } from "@/types/traffic";

function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: "i1",
    road: "A-1",
    title: "t",
    description: "",
    location: "",
    province: "Madrid",
    severity: "moderate",
    status: "active",
    category: "accident",
    reportedAt: null,
    updatedAt: null,
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    ...overrides,
  } as Incident;
}

function camera(overrides: Partial<Camera> = {}): Camera {
  return {
    id: "c1",
    name: "cam",
    road: "A-1",
    province: "Madrid",
    region: "",
    status: "available",
    updatedAt: "",
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    ...overrides,
  } as Camera;
}

function control(overrides: Partial<SpeedControl> = {}): SpeedControl {
  return {
    id: "r1",
    kind: "fixed",
    name: "control",
    road: "A-1",
    province: "Madrid",
    source: { name: "DGT", kind: "official" },
    freshness: "live",
    ...overrides,
  } as SpeedControl;
}

const complete = { total: 0, loaded: 0, isComplete: true, isPartial: false, isTruncated: false, mode: "live" as const };
const partial = { total: 10, loaded: 5, isComplete: false, isPartial: true, isTruncated: true, mode: "live" as const };

describe("stats helpers", () => {
  it("dedupes by id", () => {
    const items = dedupeById([incident({ id: "a" }), incident({ id: "a" }), incident({ id: "b" })]);
    expect(items.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("builds distribution and normalizes unknown", () => {
    const items = [incident({ category: "accident" }), incident({ category: "accident" }), incident({ category: "works" })];
    const d = distribution(items, (i) => labelCategory(i.category));
    expect(d[0]).toMatchObject({ label: "Accidente", value: 2 });
    expect(d[1]).toMatchObject({ label: "Obras", value: 1 });
  });

  it("topN limits results", () => {
    expect(topN([{label:"a",value:2},{label:"b",value:1}], 1)).toEqual([{label:"a",value:2}]);
  });

  it("uniqueCount ignores empty", () => {
    expect(uniqueCount([incident({ province: "Madrid" }), incident({ province: "madrid" }), incident({ province: "" })], (i) => i.province)).toBe(1);
  });

  it("labels unknowns", () => {
    expect(labelCategory(undefined)).toBe("Sin dato");
    expect(labelSeverity(null)).toBe("Sin dato");
    expect(labelSeverity("info")).toBe("Información");
  });
});

describe("computeTrafficStats", () => {
  it("computes totals and distributions", () => {
    const stats = computeTrafficStats({
      incidents: [
        incident({ id: "i1", road: "A-1", category: "accident", severity: "critical", province: "Madrid" }),
        incident({ id: "i2", road: "A-1", category: "works", severity: "moderate", province: "Madrid" }),
        incident({ id: "i3", road: "M-30", category: "accident", severity: "unknown", province: "Madrid" }),
      ],
      incidentsMeta: { ...complete, total: 3, loaded: 3 },
      cameras: [camera({ id: "c1", province: "Madrid", road: "A-1" }), camera({ id: "c2", province: "Sevilla", road: "A-4" })],
      camerasMeta: { ...complete, total: 2, loaded: 2 },
      controls: [control({ id: "r1", kind: "fixed", province: "Madrid" }), control({ id: "r2", kind: "section", province: "Sevilla" })],
      controlsMeta: { ...complete, total: 2, loaded: 2 },
    });

    expect(stats.incidents.total).toBe(3);
    expect(stats.incidents.byCategory.find((x) => x.label === "Accidente")?.value).toBe(2);
    expect(stats.incidents.bySeverity.find((x) => x.label === "Crítica")?.value).toBe(1);
    expect(stats.incidents.topRoads[0]).toMatchObject({ label: "A-1", value: 2 });
    expect(stats.cameras.total).toBe(2);
    expect(stats.controls.fixed).toBe(1);
    expect(stats.controls.section).toBe(1);
  });

  it("marks curiosities unavailable when partial", () => {
    const stats = computeTrafficStats({
      incidents: [incident({ id: "i1" })],
      incidentsMeta: partial,
      cameras: [camera({ id: "c1" })],
      camerasMeta: partial,
      controls: [control({ id: "r1", kind: "section" })],
      controlsMeta: partial,
    });
    expect(stats.curiosities.find((c) => c.id === "road-incidents")?.available).toBe(false);
    expect(stats.curiosities.find((c) => c.id === "section-share")?.available).toBe(false);
  });

  it("handles empty datasets", () => {
    const stats = computeTrafficStats({
      incidents: [], incidentsMeta: { ...complete, total: 0, loaded: 0 },
      cameras: [], camerasMeta: { ...complete, total: 0, loaded: 0 },
      controls: [], controlsMeta: { ...complete, total: 0, loaded: 0 },
    });
    expect(stats.incidents.total).toBe(0);
    expect(stats.controls.fixed).toBe(0);
    expect(stats.curiosities.every((c) => c.available === false)).toBe(true);
  });
});
