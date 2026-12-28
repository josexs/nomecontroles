import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return { ...actual, getCameras: vi.fn(), getIncidents: vi.fn(), getSpeedControls: vi.fn() };
});

import { getCameras, getIncidents, getSpeedControls } from "./api";
import { loadAllCameras } from "./cameras";
import { loadAllIncidentsForMap } from "./incidents";
import { loadAllSpeedControls } from "./speed-controls";

const mockedGetCameras = vi.mocked(getCameras);
const mockedGetIncidents = vi.mocked(getIncidents);
const mockedGetSpeedControls = vi.mocked(getSpeedControls);

function camera(i: number) { return { id: `cam:${i}`, name: `C${i}`, road: "A-1", province: "Madrid", region: "", status: "unknown" as const, source: { name: "DGT", kind: "official" as const }, freshness: "live" as const, updatedAt: "", geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] } }; }
function incident(i: number) { return { id: `inc:${i}`, road: "A-1", title: "t", description: "", location: "", province: "Madrid", severity: "minor" as const, status: "active" as const, category: "works" as const, reportedAt: null, updatedAt: null, source: { name: "DGT", kind: "official" as const }, freshness: "live" as const }; }
function control(i: number) { return { id: `rad:${i}`, kind: "fixed" as const, name: `R${i}`, road: "A-1", kilometerPoint: i, province: "Madrid", source: { name: "DGT", kind: "official" as const }, freshness: "live" as const, geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] } }; }

afterEach(() => vi.clearAllMocks());

describe("SSR pagination budget", () => {
  it("loads full catalog within budget", async () => {
    mockedGetCameras
      .mockResolvedValueOnce({ items: Array.from({ length: 100 }, (_, i) => camera(i)), total: 150, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: Array.from({ length: 50 }, (_, i) => camera(100 + i)), total: 150, limit: 50, offset: 100, mode: "live" });
    const res = await loadAllCameras(2000, undefined, { budgetMs: 20000, now: () => 1000 });
    expect(res.mode).toBe("live");
    expect(res.isTruncated).toBe(false);
    expect(res.cameras).toHaveLength(150);
    expect(mockedGetCameras).toHaveBeenCalledTimes(2);
  });

  it("stops before next batch when budget exhausted and keeps loaded items", async () => {
    let t = 0;
    const now = () => t;
    mockedGetCameras.mockImplementation(async (q?: { offset?: number; limit?: number }) => {
      const offset = q?.offset ?? 0;
      if (offset === 0) {
        t = 100; // after first page
        return { items: Array.from({ length: 100 }, (_, i) => camera(i)), total: 900, limit: 100, offset: 0, mode: "live" };
      }
      // batch pages consume time; after first batch budget is exhausted
      t = 25000;
      return { items: Array.from({ length: 100 }, (_, i) => camera(offset + i)), total: 900, limit: 100, offset, mode: "live" };
    });
    const res = await loadAllCameras(2000, undefined, { budgetMs: 20000, now });
    expect(res.mode).toBe("live");
    expect(res.cameras.length).toBe(500); // first page + one full batch (4 pages)
    expect(res.isTruncated).toBe(true);
    expect(res.total).toBe(900);
    expect(res.apiError).toContain("Presupuesto");
    // fetched 1 (first) + 4 (one batch) = 5, did not start next batch
    expect(mockedGetCameras).toHaveBeenCalledTimes(5);
  });

  it("does not start next batch when remaining budget is below request timeout", async () => {
    let t = 0;
    const now = () => t;
    mockedGetIncidents.mockImplementation(async (q?: { offset?: number }) => {
      if ((q?.offset ?? 0) === 0) { t = 9000; return { items: Array.from({ length: 100 }, (_, i) => incident(i)), total: 300, limit: 100, offset: 0, mode: "live" }; }
      return { items: Array.from({ length: 100 }, (_, i) => incident((q?.offset ?? 0) + i)), total: 300, limit: 100, offset: q?.offset ?? 0, mode: "live" };
    });
    // budget 20s, after first page t=9000, remaining 11000 but we require > timeoutMs (12000) to start batch? 11000 not > 12000
    const res = await loadAllIncidentsForMap(1500, undefined, { budgetMs: 20000, now });
    expect(res.mode).toBe("live");
    expect(res.incidents).toHaveLength(100);
    expect(res.isTruncated).toBe(true);
    expect(res.total).toBe(300);
    expect(mockedGetIncidents).toHaveBeenCalledTimes(1);
  });

  it("respects external abort", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(loadAllSpeedControls(2000, ctrl.signal, { budgetMs: 20000, now: () => 0 })).rejects.toMatchObject({ name: "AbortError" });
    expect(mockedGetSpeedControls).toHaveBeenCalledTimes(0);
  });

  it("keeps backward compat when no budget option provided", async () => {
    mockedGetSpeedControls
      .mockResolvedValueOnce({ items: Array.from({ length: 100 }, (_, i) => control(i)), total: 120, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: Array.from({ length: 20 }, (_, i) => control(100 + i)), total: 120, limit: 20, offset: 100, mode: "live" });
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("live");
    expect(res.isTruncated).toBe(false);
    expect(res.controls).toHaveLength(120);
  });

  it("marks speed-controls partial when budget stops mid-catalog", async () => {
    let t = 0;
    const now = () => t;
    mockedGetSpeedControls.mockImplementation(async (q?: { offset?: number }) => {
      if ((q?.offset ?? 0) === 0) { t = 100; return { items: Array.from({ length: 100 }, (_, i) => control(i)), total: 500, limit: 100, offset: 0, mode: "live" }; }
      t = 25000;
      return { items: Array.from({ length: 100 }, (_, i) => control((q?.offset ?? 0) + i)), total: 500, limit: 100, offset: q?.offset ?? 0, mode: "live" };
    });
    const res = await loadAllSpeedControls(2000, undefined, { budgetMs: 20000, now });
    expect(res.mode).toBe("live");
    expect(res.isPartial).toBe(true);
    expect(res.isTruncated).toBe(true);
    expect(res.total).toBe(500);
    expect(res.controls.length).toBeGreaterThan(0);
  });
});
