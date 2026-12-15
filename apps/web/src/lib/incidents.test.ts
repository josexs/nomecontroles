import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("./api", () => ({
  getIncidents: vi.fn(),
  getSourceStatus: vi.fn(),
}));

import { loadIncidents } from "./incidents";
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

  it("falls back to demo fixtures when API fails and marks demo", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0, mode: "demo-fallback", error: "boom" });
    const res = await loadIncidents({ limit: 20, offset: 0 });
    expect(res.mode).toBe("demo-fallback");
    expect(res.isDemoFallback).toBe(true);
    expect(res.incidents.length).toBeGreaterThan(0);
    expect(res.apiError).toBe("boom");
    // all demo fixtures should be demo freshness
    expect(res.incidents.every((i) => i.freshness === "demo")).toBe(true);
  });

  it("applies filters to demo fallback", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "down" });
    const res = await loadIncidents({ road: "A-6", limit: 50, offset: 0 });
    expect(res.isDemoFallback).toBe(true);
    expect(res.incidents.length).toBeGreaterThan(0);
    expect(res.incidents.every((i) => i.road.toLowerCase().includes("a-6"))).toBe(true);
  });

  it("forwards the lifecycle filter to the API in live mode", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0, mode: "live" });
    await loadIncidents({ lifecycle: "unseen", limit: 20, offset: 0 });
    expect(mockedGetIncidents).toHaveBeenCalledWith({ lifecycle: "unseen", limit: 20, offset: 0 });
  });

  it("ignores the lifecycle filter for demo fixtures (no lifecycle to match)", async () => {
    mockedGetIncidents.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "down" });
    const res = await loadIncidents({ lifecycle: "current", limit: 50, offset: 0 });
    expect(res.isDemoFallback).toBe(true);
    // Demo fixtures predate the lifecycle contract: filtering them out would
    // hide clearly-labeled demo data instead of real results.
    expect(res.incidents.length).toBeGreaterThan(0);
  });
});
