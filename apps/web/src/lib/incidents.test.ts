import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getIncidents: vi.fn(),
    getSourceStatus: vi.fn(),
  };
});

import { loadAllIncidentsForMap, loadIncidents } from "./incidents";
import { getIncidents } from "./api";

const mockedGetIncidents = vi.mocked(getIncidents);

afterEach(() => {
  vi.clearAllMocks();
});

describe("loadIncidents", () => {
  it("returns live data when API succeeds (even if empty)", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0, mode: "live" });
    const res = await loadIncidents({ limit: 20, offset: 0 });
    expect(res.mode).toBe("live");
    expect(res.isDemoFallback).toBe(false);
    expect(res.isEmpty).toBe(true);
    expect(res.incidents).toEqual([]);
  });

  it("returns empty result when API fails (no demo fixtures)", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0, mode: "demo-fallback", error: "boom" });
    const res = await loadIncidents({ limit: 20, offset: 0 });
    expect(res.mode).toBe("demo-fallback");
    expect(res.isDemoFallback).toBe(true);
    expect(res.incidents).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.isEmpty).toBe(true);
    expect(res.apiError).toBe("boom");
  });

  it("keeps empty fallback even when filters are provided", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "down" });
    const res = await loadIncidents({ road: "A-6", limit: 50, offset: 0 });
    expect(res.isDemoFallback).toBe(true);
    expect(res.incidents).toEqual([]);
    expect(res.total).toBe(0);
  });

  it("forwards the lifecycle filter to the API in live mode", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0, mode: "live" });
    await loadIncidents({ lifecycle: "unseen", limit: 20, offset: 0 });
    expect(mockedGetIncidents).toHaveBeenCalledWith({ lifecycle: "unseen", limit: 20, offset: 0, timeoutMs: 12000 });
  });

  it("returns empty fallback (no demo fixtures) even when lifecycle is requested", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "down" });
    const res = await loadIncidents({ lifecycle: "current", limit: 50, offset: 0 });
    expect(res.isDemoFallback).toBe(true);
    expect(res.incidents).toEqual([]);
    expect(res.total).toBe(0);
  });

  it("deduplicates identical records in the same DGT situation for route context", async () => {
    const base = {
      road: "A-3",
      title: "Obras en la vía",
      description: "Causa: roadMaintenance. Detalle: roadMaintenanceType=roadworks",
      location: "Madrid · km 16.4",
      province: "Madrid",
      direction: "positive",
      laneInfo: "rightLane",
      severity: "unknown" as const,
      status: "active" as const,
      category: "works" as const,
      reportedAt: "2026-12-20T08:00:00Z",
      updatedAt: "2026-12-20T08:00:00Z",
      startAt: "2026-12-20T08:00:00Z",
      endAt: null,
      geometry: { type: "Point" as const, coordinates: [-3.543184, 40.345875] },
      source: { name: "DGT (NAP DATEX2 v3.7 incidents)", kind: "official" as const },
      freshness: "live" as const,
    };
    mockedGetIncidents.mockResolvedValue({
      items: [
        { ...base, id: "dgt:sit:8212884:rec:11374304" },
        { ...base, id: "dgt:sit:8212884:rec:11374305" },
      ],
      total: 2,
      limit: 100,
      offset: 0,
      mode: "live",
    });

    const res = await loadAllIncidentsForMap();
    expect(res.incidents).toHaveLength(1);
    expect(res.total).toBe(1);
    expect(res.isTruncated).toBe(false);
  });
});
