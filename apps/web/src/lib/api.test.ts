import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getCameras, getIncidents, getSourceStatus, getIncidentById, withTransientTimeoutRetry } from "./api";

const originalFetch = global.fetch;
const originalEnv = process.env.API_BASE_URL;

beforeEach(() => {
  process.env.API_BASE_URL = "http://localhost:8000";
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env.API_BASE_URL = originalEnv;
  vi.restoreAllMocks();
});

describe("getIncidents", () => {
  it("returns live incidents on success", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ id: "1", road: "A-6", title: "x", description: "", location: "", province: "Madrid", severity: "minor", status: "active", category: "works", reportedAt: null, updatedAt: null, source: { name: "DGT", kind: "official" }, freshness: "live" }],
        meta: { total: 1, limit: 20, offset: 0 },
      }),
    }) as unknown as typeof fetch;

    const res = await getIncidents({ road: "A-6", limit: 20, offset: 0 });
    expect(res.mode).toBe("live");
    expect(res.total).toBe(1);
    expect(res.items[0].road).toBe("A-6");
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/v1/incidents?");
    expect(String(fetchMock.mock.calls[0][0])).toContain("road=A-6");
  });

  it("returns demo-fallback on fetch failure", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")) as unknown as typeof fetch;
    const res = await getIncidents({ limit: 10, offset: 0 });
    expect(res.mode).toBe("demo-fallback");
    expect(res.items).toEqual([]);
    expect(res.error).toContain("ECONNREFUSED");
  });

  it("returns demo-fallback on non-ok response", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch;
    const res = await getIncidents();
    expect(res.mode).toBe("demo-fallback");
    expect(res.error).toContain("500");
  });

  it("returns demo-fallback on timeout (aborted request)", async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(new DOMException("The operation was aborted.", "AbortError")) as unknown as typeof fetch;
    const res = await getIncidents({ limit: 10, offset: 0 });
    expect(res.mode).toBe("demo-fallback");
    expect(res.items).toEqual([]);
  });

  it("forwards the lifecycle filter and exposes traceability fields", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          {
            id: "1",
            road: "A-6",
            title: "x",
            description: "",
            location: "",
            province: "Madrid",
            severity: "minor",
            status: "active",
            category: "works",
            reportedAt: null,
            updatedAt: null,
            source: { name: "DGT", kind: "official" },
            freshness: "live",
            observedAt: "2026-12-14T09:29:30Z",
            firstSeenAt: "2026-12-12T10:00:00Z",
            resolvedAt: null,
            lastRunId: "abc123",
            lifecycle: "current",
          },
        ],
        meta: { total: 1, limit: 20, offset: 0 },
      }),
    }) as unknown as typeof fetch;

    const res = await getIncidents({ lifecycle: "current", limit: 20, offset: 0 });
    expect(res.mode).toBe("live");
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(String(fetchMock.mock.calls[0][0])).toContain("lifecycle=current");
    expect(res.items[0].lifecycle).toBe("current");
    expect(res.items[0].firstSeenAt).toBe("2026-12-12T10:00:00Z");
    expect(res.items[0].resolvedAt).toBeNull();
    expect(res.items[0].lastRunId).toBe("abc123");
  });

  it("omits the lifecycle param when no filter is set", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [], meta: { total: 0, limit: 20, offset: 0 } }),
    }) as unknown as typeof fetch;

    await getIncidents({ limit: 20, offset: 0 });
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("lifecycle");
  });
});

describe("timeout handling (SSR resilience)", () => {
  it("marks internal timeout as timedOut (not external cancellation)", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn((_input: unknown, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          signal?.addEventListener("abort", () => {
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }) as unknown as typeof fetch;

      const pending = getIncidents({ limit: 10, offset: 0, timeoutMs: 15000 });
      await vi.advanceTimersByTimeAsync(15000);
      const res = await pending;
      expect(res.mode).toBe("demo-fallback");
      expect(res.timedOut).toBe(true);
      expect(res.error).toContain("aborted");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not time out before configured timeoutMs (propagation)", async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      global.fetch = vi.fn((_input: unknown, init?: RequestInit) => {
        return new Promise((resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          signal?.addEventListener("abort", () => {
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
          setTimeout(() => {
            resolved = true;
            resolve({
              ok: true,
              json: async () => ({ data: [], meta: { total: 0, limit: 10, offset: 0 } }),
            });
          }, 5000);
        });
      }) as unknown as typeof fetch;

      const pending = getIncidents({ limit: 10, offset: 0, timeoutMs: 15000 });
      await vi.advanceTimersByTimeAsync(5000);
      const res = await pending;
      expect(resolved).toBe(true);
      expect(res.mode).toBe("live");
      expect(res.timedOut).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses default 4s timeout when timeoutMs is not provided", async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn((_input: unknown, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          signal?.addEventListener("abort", () => {
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }) as unknown as typeof fetch;

      const pending = getIncidents({ limit: 10, offset: 0 });
      await vi.advanceTimersByTimeAsync(4000);
      const res = await pending;
      expect(res.mode).toBe("demo-fallback");
      expect(res.timedOut).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("external abort is not marked as timedOut and is rethrown", async () => {
    const ctrl = new AbortController();
    global.fetch = vi.fn((_input: unknown, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal as AbortSignal | undefined;
        signal?.addEventListener("abort", () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const pending = getIncidents({ limit: 10, offset: 0, timeoutMs: 15000, signal: ctrl.signal });
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("getIncidentById", () => {
  it("returns item on success", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { id: "abc", road: "A-1", title: "t", description: "", location: "", province: "Madrid", severity: "minor", status: "active", category: "works", reportedAt: null, updatedAt: null, source: { name: "DGT", kind: "official" }, freshness: "live" }, meta: {} }),
    }) as unknown as typeof fetch;
    const res = await getIncidentById("abc");
    expect(res.mode).toBe("live");
    expect(res.item?.id).toBe("abc");
  });

  it("falls back on connection error", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("timeout")) as unknown as typeof fetch;
    const res = await getIncidentById("abc");
    expect(res.mode).toBe("demo-fallback");
    expect(res.item).toBeNull();
  });

  it("falls back on refused connection (fetch failed)", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed")) as unknown as typeof fetch;
    const res = await getIncidentById("abc");
    expect(res.mode).toBe("demo-fallback");
    expect(res.item).toBeNull();
    expect(res.error).toContain("fetch failed");
  });

  it("falls back on timeout (aborted request)", async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(new DOMException("The operation was aborted.", "AbortError")) as unknown as typeof fetch;
    const res = await getIncidentById("abc");
    expect(res.mode).toBe("demo-fallback");
    expect(res.item).toBeNull();
    expect(res.timedOut).toBe(true);
  });

  it("returns live with null item on 404 without demo fallback", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch;
    const res = await getIncidentById("missing-id");
    expect(res.mode).toBe("live");
    expect(res.item).toBeNull();
    expect(res.error).toBeUndefined();
  });

  it("falls back on 500 server error", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch;
    const res = await getIncidentById("abc");
    expect(res.mode).toBe("demo-fallback");
    expect(res.item).toBeNull();
    expect(res.error).toContain("500");
    expect(res.timedOut).toBe(false);
  });

  it("propagates external abort (not fallback)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    global.fetch = vi.fn().mockRejectedValue(new DOMException("The operation was aborted.", "AbortError")) as unknown as typeof fetch;
    await expect(getIncidentById("abc", ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("detail SSR retry: retries once on internal timeout then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new DOMException("The operation was aborted.", "AbortError"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { id: "abc", road: "A-1", title: "t", description: "", location: "", province: "Madrid", severity: "minor", status: "active", category: "works", reportedAt: null, updatedAt: null, source: { name: "DGT", kind: "official" }, freshness: "live" }, meta: {} }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;
    const res = await withTransientTimeoutRetry(() => getIncidentById("abc"), 1);
    expect(res.mode).toBe("live");
    expect(res.item?.id).toBe("abc");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("detail SSR retry: does not retry functional HTTP error", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    global.fetch = fetchMock as unknown as typeof fetch;
    const res = await withTransientTimeoutRetry(() => getIncidentById("abc"), 1);
    expect(res.mode).toBe("demo-fallback");
    expect(res.timedOut).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("detail SSR retry: two consecutive timeouts make exactly two calls total", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new DOMException("The operation was aborted.", "AbortError"));
    global.fetch = fetchMock as unknown as typeof fetch;
    const res = await withTransientTimeoutRetry(() => getIncidentById("abc"), 1);
    expect(res.mode).toBe("demo-fallback");
    expect(res.timedOut).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("getSourceStatus", () => {
  it("returns sources on success", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sources: [{ sourceKey: "dgt_incidents_v37", name: "DGT", kind: "official", url: "x", enabled: true, lastAttemptAt: null, lastSuccessAt: null, lastErrorAt: null, lastError: null, lastRecordCount: 0, lastDurationMs: 1, lastRunStatus: "ok", freshness: "stale", staleAfterSeconds: 300 }] }, meta: {} }),
    }) as unknown as typeof fetch;
    const res = await getSourceStatus();
    expect(res.mode).toBe("live");
    expect(res.sources[0].sourceKey).toBe("dgt_incidents_v37");
  });

  it("falls back on error", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("down")) as unknown as typeof fetch;
    const res = await getSourceStatus();
    expect(res.mode).toBe("demo-fallback");
    expect(res.sources).toEqual([]);
  });
});

function hangingFetch(): ReturnType<typeof vi.fn> {
  return vi.fn().mockImplementation(
    (_url: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      }),
  );
}

describe("AbortSignal support", () => {
  it("getIncidents rethrows user abort instead of demo-fallback", async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch;
    const ctrl = new AbortController();
    const pending = getIncidents({ limit: 10, offset: 0, signal: ctrl.signal });
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("getIncidents rejects immediately on a pre-aborted signal without fetching", async () => {
    const fetchMock = (global.fetch = vi.fn() as unknown as typeof fetch);
    await expect(getIncidents({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("getSourceStatus rethrows user abort instead of demo-fallback", async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch;
    const ctrl = new AbortController();
    const pending = getSourceStatus(ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("getCameras rethrows user abort instead of demo-fallback", async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch;
    const ctrl = new AbortController();
    const pending = getCameras({ limit: 10, offset: 0, signal: ctrl.signal });
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("getSpeedControls", () => {
  it("queries the speed-controls endpoint with kind filter", async () => {
    const { getSpeedControls } = await import("./api");
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ id: "dgrad:1", kind: "fixed", road: "A-2", name: "A-2 · km 202,3", source: { name: "DGT", kind: "official" }, freshness: "live" }],
        meta: { total: 1, limit: 50, offset: 0 },
      }),
    }) as unknown as typeof fetch;

    const res = await getSpeedControls({ kind: "fixed", limit: 50, offset: 0 });
    expect(res.mode).toBe("live");
    expect(res.total).toBe(1);
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/v1/speed-controls?");
    expect(String(fetchMock.mock.calls[0][0])).toContain("kind=fixed");
  });

  it("returns empty (no fixtures) on fetch failure", async () => {
    const { getSpeedControls } = await import("./api");
    global.fetch = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")) as unknown as typeof fetch;
    const res = await getSpeedControls({ limit: 10, offset: 0 });
    expect(res.mode).toBe("demo-fallback");
    expect(res.items).toEqual([]);
  });
});
