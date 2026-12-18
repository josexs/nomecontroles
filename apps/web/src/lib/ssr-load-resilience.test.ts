import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", async () => {
  const actual = await vi.importActual<typeof import("./api")>("./api");
  return {
    ...actual,
    getCameras: vi.fn(),
    getIncidents: vi.fn(),
    getSpeedControls: vi.fn(),
    getSourceStatus: vi.fn(),
  };
});

import { getCameras, getIncidents, getSpeedControls, getSourceStatus, SSR_TIMEOUT_MS, isTransientTimeout } from "./api";
import { loadAllCameras } from "./cameras";
import { loadAllIncidentsForMap } from "./incidents";
import { loadAllSpeedControls } from "./speed-controls";

const mockedGetCameras = vi.mocked(getCameras);
const mockedGetIncidents = vi.mocked(getIncidents);
const mockedGetSpeedControls = vi.mocked(getSpeedControls);
const mockedGetSourceStatus = vi.mocked(getSourceStatus);

function camera(i: number) {
  return { id: `cam:${i}`, name: `C${i}`, road: "A-1", province: "Madrid", region: "", status: "unknown" as const, source: { name: "DGT", kind: "official" as const }, freshness: "live" as const, updatedAt: "", geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] } };
}
function incident(i: number) {
  return { id: `inc:${i}`, road: "A-1", title: "t", description: "", location: "", province: "Madrid", severity: "minor" as const, status: "active" as const, category: "works" as const, reportedAt: null, updatedAt: null, source: { name: "DGT", kind: "official" as const }, freshness: "live" as const };
}
function control(i: number) {
  return { id: `rad:${i}`, kind: i % 2 === 0 ? "fixed" as const : "section" as const, name: `R${i}`, road: "A-1", province: "Madrid", source: { name: "DGT", kind: "official" as const }, freshness: "live" as const, geometry: { type: "Point" as const, coordinates: [-3.7, 40.4] } };
}

afterEach(() => vi.clearAllMocks());

describe("SSR cold-start resilience", () => {
  it("uses SSR timeout for first page (warm fast response, no retry)", async () => {
    mockedGetCameras.mockResolvedValue({ items: [camera(1)], total: 1, limit: 100, offset: 0, mode: "live" });
    const res = await loadAllCameras();
    expect(res.mode).toBe("live");
    expect(res.cameras).toHaveLength(1);
    expect(mockedGetCameras).toHaveBeenCalledTimes(1);
    expect(mockedGetCameras.mock.calls[0][0]).toMatchObject({ offset: 0, timeoutMs: SSR_TIMEOUT_MS });
  });

  it("retries once on transient timeout (first page) and loads data", async () => {
    mockedGetCameras
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [camera(1), camera(2)], total: 2, limit: 100, offset: 0, mode: "live" });

    const res = await loadAllCameras();
    expect(res.mode).toBe("live");
    expect(res.isDemoFallback).toBe(false);
    expect(res.cameras).toHaveLength(2);
    expect(mockedGetCameras).toHaveBeenCalledTimes(2);
    // same request shape on retry
    expect(mockedGetCameras.mock.calls[1][0]).toMatchObject({ offset: 0, limit: 100, timeoutMs: SSR_TIMEOUT_MS });
  });

  it("returns unavailable (no fake empty-as-real) when both attempts time out", async () => {
    mockedGetIncidents
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true });

    const res = await loadAllIncidentsForMap();
    expect(res.mode).toBe("demo-fallback");
    expect(res.isDemoFallback).toBe(true);
    expect(res.incidents).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.isTruncated).toBe(false);
    expect(res.apiError).toContain("aborted");
    expect(mockedGetIncidents).toHaveBeenCalledTimes(2);
  });

  it("does not retry external cancellation (pre-aborted signal)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(loadAllCameras(2000, ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(mockedGetCameras).toHaveBeenCalledTimes(0);
  });

  it("does not retry definitive HTTP errors (non-timeout)", async () => {
    mockedGetSpeedControls.mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "API error 500", timedOut: false });
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("demo-fallback");
    expect(res.isDemoFallback).toBe(true);
    expect(res.apiError).toContain("500");
    expect(mockedGetSpeedControls).toHaveBeenCalledTimes(1);
  });

  it("keeps loaded pages and marks partial when a mid-page fails", async () => {
    mockedGetCameras
      .mockResolvedValueOnce({ items: Array.from({ length: 100 }, (_, i) => camera(i)), total: 250, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: Array.from({ length: 100 }, (_, i) => camera(100 + i)), total: 250, limit: 100, offset: 100, mode: "live" })
      .mockResolvedValueOnce({ items: [], total: 250, limit: 50, offset: 200, mode: "demo-fallback", error: "API error 503", timedOut: false });

    const res = await loadAllCameras();
    expect(res.mode).toBe("live");
    expect(res.cameras).toHaveLength(200);
    expect(res.total).toBe(250);
    expect(res.isTruncated).toBe(true);
    expect(res.apiError).toContain("503");
  });

  it("one source can fail while others remain usable (independent results)", async () => {
    // incidents fail (timeout twice)
    mockedGetIncidents
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true });
    // cameras succeed
    mockedGetCameras.mockResolvedValueOnce({ items: [camera(1)], total: 1, limit: 100, offset: 0, mode: "live" });

    const [incidents, cameras] = await Promise.all([loadAllIncidentsForMap(), loadAllCameras()]);
    expect(incidents.mode).toBe("demo-fallback");
    expect(incidents.incidents).toEqual([]);
    expect(cameras.mode).toBe("live");
    expect(cameras.cameras).toHaveLength(1);
  });
});

describe("SSR loader retries on first page for incidents and speed-controls", () => {
  it("retries incidents first page once on transient timeout", async () => {
    mockedGetIncidents
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [incident(1)], total: 1, limit: 100, offset: 0, mode: "live" });
    const res = await loadAllIncidentsForMap();
    expect(res.mode).toBe("live");
    expect(res.incidents).toHaveLength(1);
    expect(mockedGetIncidents).toHaveBeenCalledTimes(2);
    expect(mockedGetIncidents.mock.calls[0][0]).toMatchObject({ offset: 0, timeoutMs: SSR_TIMEOUT_MS, lifecycle: "current" });
  });

  it("retries speed-controls first page once on transient timeout", async () => {
    mockedGetSpeedControls
      .mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0, mode: "demo-fallback", error: "This operation was aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [control(1)], total: 1, limit: 100, offset: 0, mode: "live" });
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("live");
    expect(res.controls).toHaveLength(1);
    expect(mockedGetSpeedControls).toHaveBeenCalledTimes(2);
    expect(mockedGetSpeedControls.mock.calls[0][0]).toMatchObject({ offset: 0, timeoutMs: SSR_TIMEOUT_MS });
  });

  it("does not retry a mid-page transient timeout (keeps partial data)", async () => {
    mockedGetCameras
      .mockResolvedValueOnce({ items: Array.from({ length: 100 }, (_, i) => camera(i)), total: 200, limit: 100, offset: 0, mode: "live" })
      .mockResolvedValueOnce({ items: [], total: 200, limit: 100, offset: 100, mode: "demo-fallback", error: "This operation was aborted", timedOut: true });
    const res = await loadAllCameras();
    expect(res.mode).toBe("live");
    expect(res.cameras).toHaveLength(100);
    expect(res.isTruncated).toBe(true);
    expect(res.apiError).toContain("aborted");
    expect(mockedGetCameras).toHaveBeenCalledTimes(2); // no third retry
  });

  it("does not retry on external cancellation during pagination", async () => {
    const ctrl = new AbortController();
    mockedGetIncidents
      .mockResolvedValueOnce({ items: Array.from({ length: 100 }, (_, i) => incident(i)), total: 200, limit: 100, offset: 0, mode: "live" })
      .mockImplementationOnce(async () => {
        ctrl.abort();
        throw new DOMException("The operation was aborted.", "AbortError");
      });
    await expect(loadAllIncidentsForMap(1500, ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(mockedGetIncidents).toHaveBeenCalledTimes(2);
  });
});

describe("loadSourceStatus transient retry", () => {
  it("retries once on timeout then succeeds", async () => {
    const { loadSourceStatus } = await import("./incidents");
    mockedGetSourceStatus
      .mockResolvedValueOnce({ sources: [], mode: "demo-fallback", error: "This operation was aborted", timedOut: true })
      .mockResolvedValueOnce({ sources: [{ sourceKey: "dgt_incidents_v37", name: "DGT", kind: "official", url: "x", enabled: true, lastAttemptAt: null, lastSuccessAt: null, lastErrorAt: null, lastError: null, lastRecordCount: 1, lastDurationMs: 1, lastRunStatus: "ok", freshness: "live", staleAfterSeconds: 300 }], mode: "live" });
    const res = await loadSourceStatus();
    expect(res.mode).toBe("live");
    expect(res.sources).toHaveLength(1);
    expect(mockedGetSourceStatus).toHaveBeenCalledTimes(2);
  });

  it("does not retry when external signal was not used but error is definitive", async () => {
    const { loadSourceStatus } = await import("./incidents");
    mockedGetSourceStatus.mockResolvedValueOnce({ sources: [], mode: "demo-fallback", error: "API error 500", timedOut: false });
    const res = await loadSourceStatus();
    expect(res.mode).toBe("demo-fallback");
    expect(mockedGetSourceStatus).toHaveBeenCalledTimes(1);
  });
});

describe("isTransientTimeout helper", () => {
  it("matches only demo-fallback caused by internal timeout", () => {
    expect(isTransientTimeout({ mode: "demo-fallback", timedOut: true })).toBe(true);
    expect(isTransientTimeout({ mode: "demo-fallback", timedOut: false })).toBe(false);
    expect(isTransientTimeout({ mode: "demo-fallback" })).toBe(false);
    expect(isTransientTimeout({ mode: "live", timedOut: true })).toBe(false);
  });
});
