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

import { getCameras, getIncidents, getSpeedControls, getSourceStatus, SSR_TIMEOUT_MS, SSR_WARMUP_TIMEOUT_MS, withTransientTimeoutRetry } from "./api";
import { loadIncidents, loadSourceStatusWarmup } from "./incidents";
import { loadCameras } from "./cameras";
import { loadSpeedControls } from "./speed-controls";

const mockedGetCameras = vi.mocked(getCameras);
const mockedGetIncidents = vi.mocked(getIncidents);
const mockedGetSpeedControls = vi.mocked(getSpeedControls);
const mockedGetSourceStatus = vi.mocked(getSourceStatus);

afterEach(() => vi.clearAllMocks());

describe("SSR warmup", () => {
  it("uses warmup timeout and does not retry", async () => {
    mockedGetSourceStatus.mockResolvedValueOnce({ sources: [], mode: "demo-fallback", error: "aborted", timedOut: true });
    const res = await loadSourceStatusWarmup();
    expect(res.mode).toBe("demo-fallback");
    expect(mockedGetSourceStatus).toHaveBeenCalledTimes(1);
    expect(mockedGetSourceStatus).toHaveBeenCalledWith(undefined, SSR_WARMUP_TIMEOUT_MS);
  });

  it("returns live on fast warmup response", async () => {
    mockedGetSourceStatus.mockResolvedValueOnce({ sources: [{ sourceKey: "dgt_incidents_v37", name: "DGT", kind: "official", url: "x", enabled: true, lastAttemptAt: null, lastSuccessAt: null, lastErrorAt: null, lastError: null, lastRecordCount: 1, lastDurationMs: 1, lastRunStatus: "ok", freshness: "live", staleAfterSeconds: 300 }], mode: "live" });
    const res = await loadSourceStatusWarmup();
    expect(res.mode).toBe("live");
    expect(mockedGetSourceStatus).toHaveBeenCalledTimes(1);
  });
});

describe("SSR loader policy consistency", () => {
  it("loadIncidents uses SSR timeout and retries transient timeout", async () => {
    mockedGetIncidents
      .mockResolvedValueOnce({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [{ id: "1" } as never], total: 1, limit: 50, offset: 0, mode: "live" });
    const res = await loadIncidents({ lifecycle: "current", limit: 50 });
    expect(res.mode).toBe("live");
    expect(res.incidents).toHaveLength(1);
    expect(mockedGetIncidents).toHaveBeenCalledTimes(2);
    expect(mockedGetIncidents.mock.calls[0][0]).toMatchObject({ timeoutMs: SSR_TIMEOUT_MS, lifecycle: "current" });
  });

  it("loadIncidents does not retry on non-timeout error", async () => {
    mockedGetIncidents.mockResolvedValueOnce({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "API error 500", timedOut: false });
    const res = await loadIncidents({ limit: 50 });
    expect(res.mode).toBe("demo-fallback");
    expect(mockedGetIncidents).toHaveBeenCalledTimes(1);
  });

  it("loadCameras uses SSR timeout and retries transient timeout", async () => {
    mockedGetCameras
      .mockResolvedValueOnce({ items: [], total: 0, limit: 4, offset: 0, mode: "demo-fallback", error: "aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [{ id: "c1", source: { name: "DGT", kind: "official" }, freshness: "live" } as never], total: 1, limit: 4, offset: 0, mode: "live" });
    const res = await loadCameras({ limit: 4 });
    expect(res.mode).toBe("live");
    expect(mockedGetCameras).toHaveBeenCalledTimes(2);
    expect(mockedGetCameras.mock.calls[0][0]).toMatchObject({ timeoutMs: SSR_TIMEOUT_MS });
  });

  it("loadSpeedControls uses SSR timeout and retries transient timeout", async () => {
    mockedGetSpeedControls
      .mockResolvedValueOnce({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "aborted", timedOut: true })
      .mockResolvedValueOnce({ items: [{ id: "r1", source: { name: "DGT", kind: "official" }, freshness: "live" } as never], total: 1, limit: 50, offset: 0, mode: "live" });
    const res = await loadSpeedControls({ limit: 50 });
    expect(res.mode).toBe("live");
    expect(mockedGetSpeedControls).toHaveBeenCalledTimes(2);
    expect(mockedGetSpeedControls.mock.calls[0][0]).toMatchObject({ timeoutMs: SSR_TIMEOUT_MS });
  });

  it("respects retryTransientTimeouts=false (budget exhausted by warmup)", async () => {
    mockedGetIncidents.mockResolvedValueOnce({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "aborted", timedOut: true });
    const res = await loadIncidents({ limit: 50 }, { retryTransientTimeouts: false });
    expect(res.mode).toBe("demo-fallback");
    expect(mockedGetIncidents).toHaveBeenCalledTimes(1);
  });

  it("does not retry 4xx/functional errors", async () => {
    mockedGetIncidents.mockResolvedValueOnce({ items: [], total: 0, limit: 50, offset: 0, mode: "demo-fallback", error: "API error 404", timedOut: false });
    const res = await loadIncidents({ limit: 50 });
    expect(res.mode).toBe("demo-fallback");
    expect(mockedGetIncidents).toHaveBeenCalledTimes(1);
  });
});

describe("withTransientTimeoutRetry", () => {
  it("retries only when transient timeout", async () => {
    const fn = vi.fn()
      .mockResolvedValueOnce({ mode: "demo-fallback", timedOut: true })
      .mockResolvedValueOnce({ mode: "live", timedOut: false });
    const res = await withTransientTimeoutRetry(fn, 1);
    expect(res.mode).toBe("live");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-timeout fallback", async () => {
    const fn = vi.fn().mockResolvedValueOnce({ mode: "demo-fallback", timedOut: false, error: "API error 500" });
    const res = await withTransientTimeoutRetry(fn, 1);
    expect((res as { mode: string; timedOut: boolean; error?: string }).error).toContain("500");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
