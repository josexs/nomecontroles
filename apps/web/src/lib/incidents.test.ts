import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getIncidents: vi.fn(),
    getSourceStatus: vi.fn(),
  };
});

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
});
