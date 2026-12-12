import { describe, expect, it } from "vitest";

import { filterCameras, filterIncidents } from "./map-data";
import type { Camera, Incident } from "@/types/traffic";

describe("filterIncidents", () => {
  const base = (over: Partial<Incident>): Incident =>
    ({
      id: "a",
      road: "A-6",
      title: "t",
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
      ...over,
    }) as Incident;

  it("matches road/province case-insensitively like the backend", () => {
    const items = [base({ id: "1", road: "A-6", province: "Madrid" }), base({ id: "2", road: "AP-6", province: "Segovia" })];
    expect(filterIncidents(items, { road: "a-6" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterIncidents(items, { province: "SEGOVIA" }).map((i) => i.id)).toEqual(["2"]);
  });

  it("filters by exact category and freshness", () => {
    const items = [
      base({ id: "1", category: "works", freshness: "live" }),
      base({ id: "2", category: "accident", freshness: "stale" }),
    ];
    expect(filterIncidents(items, { category: "works" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterIncidents(items, { freshness: "stale" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterIncidents(items, { category: "works", freshness: "stale" })).toHaveLength(0);
  });

  it("returns everything when the filter is empty", () => {
    const items = [base({ id: "1" })];
    expect(filterIncidents(items, {})).toHaveLength(1);
  });
});

describe("filterCameras", () => {
  it("matches road/province case-insensitively", () => {
    const items = [
      { id: "1", road: "A-1", province: "SEGOVIA" },
      { id: "2", road: "A-62", province: "BURGOS" },
    ] as Camera[];
    expect(filterCameras(items, { road: "a-1" }).map((c) => c.id)).toEqual(["1"]);
    expect(filterCameras(items, { province: "burgos" }).map((c) => c.id)).toEqual(["2"]);
  });
});

describe("incidentFilterOptions/cameraFilterOptions", () => {
  it("returns sorted unique values, skipping blanks", async () => {
    const { incidentFilterOptions, cameraFilterOptions } = await import("./map-data");
    const incidents = [
      { road: "N-340", province: "Alicante", category: "works" },
      { road: "A-6", province: "", category: "works" },
      { road: "A-6", province: "Madrid", category: "accident" },
    ] as Incident[];
    expect(incidentFilterOptions(incidents)).toEqual({
      categories: ["accident", "works"],
      provinces: ["Alicante", "Madrid"],
      roads: ["A-6", "N-340"],
    });
    const cameras = [
      { road: "A-1", province: "SEGOVIA" },
      { road: "A-1", province: "" },
    ] as Camera[];
    expect(cameraFilterOptions(cameras)).toEqual({ provinces: ["SEGOVIA"], roads: ["A-1"] });
  });
});

describe("buildIncidentCollection/buildCameraCollection", () => {
  it("keeps only valid points, dedupes, colors by severity, dims stale", async () => {
    const { buildCameraCollection, buildIncidentCollection } = await import("./map-data");
    const incidents = [
      { id: "1", road: "A-6", severity: "critical", freshness: "live", geometry: { type: "Point", coordinates: [1, 2] } },
      { id: "1", road: "A-6", severity: "critical", freshness: "live", geometry: { type: "Point", coordinates: [1, 2] } },
      { id: "2", road: "N-340", severity: "unknown", freshness: "stale", geometry: { type: "LineString", coordinates: [[3, 4], [5, 6]] } },
      { id: "3", road: "X", severity: "minor", freshness: "live", geometry: null },
      { id: "4", road: "Y", severity: "minor", freshness: "live", geometry: { type: "Point", coordinates: [999, 999] } },
    ] as unknown as Incident[];
    const col = buildIncidentCollection(incidents);
    expect(col.features.map((f) => f.properties.id).sort()).toEqual(["1", "2"]);
    expect(col.features.find((f) => f.properties.id === "1")?.properties.color).toBe("#EF4444");
    expect(col.features.find((f) => f.properties.id === "2")?.properties.opacity).toBe(0.45);
    expect(col.features.find((f) => f.properties.id === "2")?.geometry.coordinates).toEqual([4, 5]);

    const cameras = [
      { id: "c1", name: "A-1", status: "unknown", geometry: { type: "Point", coordinates: [0, 1] } },
      { id: "c1", name: "A-1", status: "unknown", geometry: { type: "Point", coordinates: [0, 1] } },
      { id: "c2", name: "X", status: "unknown", geometry: null },
    ] as unknown as Camera[];
    const cam = buildCameraCollection(cameras);
    expect(cam.features.map((f) => f.properties.id)).toEqual(["c1"]);
    expect(cam.features[0].properties.color).toBe("#38BDF8");
  });
});

describe("reselectAfterRefresh", () => {
  it("preserves the selection when the record still exists", async () => {
    const { reselectAfterRefresh } = await import("./map-data");
    expect(reselectAfterRefresh([{ id: "a" }, { id: "b" }], "b")).toBe("b");
    expect(reselectAfterRefresh([{ id: "a" }], "b")).toBeNull();
    expect(reselectAfterRefresh([{ id: "a" }], null)).toBeNull();
  });
});

describe("resolveSelection", () => {
  it("returns null without selection", async () => {
    const { resolveSelection } = await import("./map-data");
    const lookups = { incident: () => null, camera: () => null, radar: () => null };
    expect(resolveSelection(null, lookups)).toBeNull();
  });

  it("resolves each kind when the record exists", async () => {
    const { resolveSelection } = await import("./map-data");
    const lookups = {
      incident: (id: string) => (id === "i1" ? { id: "i1" } : null),
      camera: (id: string) => (id === "c1" ? { id: "c1" } : null),
      radar: (id: string) => (id === "r1" ? { id: "r1" } : null),
    };
    expect(resolveSelection({ kind: "incident", id: "i1" }, lookups)).toEqual({ kind: "incident", record: { id: "i1" } });
    expect(resolveSelection({ kind: "camera", id: "c1" }, lookups)).toEqual({ kind: "camera", record: { id: "c1" } });
    expect(resolveSelection({ kind: "radar", id: "r1" }, lookups)).toEqual({ kind: "radar", record: { id: "r1" } });
  });

  it("returns null when the record vanished (stale filter or refresh)", async () => {
    const { resolveSelection } = await import("./map-data");
    const lookups = { incident: () => null, camera: () => null, radar: () => null };
    expect(resolveSelection({ kind: "incident", id: "gone" }, lookups)).toBeNull();
    expect(resolveSelection({ kind: "camera", id: "gone" }, lookups)).toBeNull();
    expect(resolveSelection({ kind: "radar", id: "gone" }, lookups)).toBeNull();
  });

  it("never mixes kinds", async () => {
    const { resolveSelection } = await import("./map-data");
    const lookups = {
      incident: (id: string) => (id === "x" ? { id: "x" } : null),
      camera: (id: string) => (id === "x" ? { id: "x" } : null),
      radar: () => null,
    };
    // Same id present as incident and camera: the selection kind decides.
    expect(resolveSelection({ kind: "camera", id: "x" }, lookups)?.kind).toBe("camera");
    expect(resolveSelection({ kind: "incident", id: "x" }, lookups)?.kind).toBe("incident");
  });
});

describe("map pipeline on live-shaped records", () => {
  it("filters then clusters stale LineString incidents without inventing data", async () => {
    const { buildIncidentCollection, filterIncidents } = await import("./map-data");
    const live = (over: Record<string, unknown>): Incident =>
      ({
        id: "x",
        road: "A-68",
        title: "t",
        description: "",
        location: "",
        province: "Zaragoza",
        municipality: "Zaragoza",
        direction: "positive",
        severity: "unknown",
        status: "active",
        category: "obstruction",
        reportedAt: "2026-12-12T10:00:00Z",
        updatedAt: "2026-12-12T11:00:00Z",
        laneInfo: "rightLane",
        source: { name: "DGT", kind: "official" },
        freshness: "live",
        observedAt: "2026-12-12T12:00:00Z",
        ...over,
      }) as unknown as Incident;
    const items = [
      live({ id: "1", geometry: { type: "LineString", coordinates: [[-1.1, 41.7], [-1.11, 41.75]] } }),
      live({ id: "2", freshness: "stale", geometry: { type: "Point", coordinates: [-3.7, 40.4] } }),
      live({ id: "3", freshness: "stale", geometry: null }),
    ];
    const visible = filterIncidents(items, { freshness: "live" });
    expect(visible.map((i) => i.id)).toEqual(["1"]);
    const col = buildIncidentCollection(items);
    // midpoint of the segment by length, gray for unknown severity, stale dimmed
    const mid = col.features.find((f) => f.properties.id === "1")?.geometry.coordinates;
    expect(mid?.[0]).toBeCloseTo(-1.105, 9);
    expect(mid?.[1]).toBeCloseTo(41.725, 9);
    expect(col.features.find((f) => f.properties.id === "1")?.properties.color).toBe("#9CA3AF");
    expect(col.features.find((f) => f.properties.id === "2")?.properties.opacity).toBe(0.45);
  });
});
