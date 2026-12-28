import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { loadAllSpeedControls } from "./speed-controls";
import type { SpeedControl } from "@/types/traffic";

const originalFetch = global.fetch;
const originalEnv = process.env.API_BASE_URL;

function makeItem(i: number): SpeedControl {
  return {
    id: `dgrad:test${i}`,
    sourceId: `GUID_TEST${i}`,
    kind: i % 5 === 0 ? "section" : "fixed",
    name: `A-2 · km ${i}`,
    road: "A-2",
    kilometerPoint: i,
    province: "Zaragoza",
    geometry: { type: "Point", coordinates: [-1.9, 41.3] },
    source: { name: "DGT", kind: "official" },
    freshness: "live",
  };
}

function mockPagedCatalogue(total: number, failOffsets: number[] = [], failWith = "boom") {
  const all = Array.from({ length: total }, (_, i) => makeItem(i));
  global.fetch = vi.fn().mockImplementation((input: unknown) => {
    const url = String(input);
    const u = new URL(url, "http://localhost:8000");
    const offset = Number(u.searchParams.get("offset") ?? 0);
    const limit = Number(u.searchParams.get("limit") ?? 100);
    if (failOffsets.includes(offset)) {
      return Promise.reject(new Error(failWith));
    }
    return Promise.resolve({
      ok: true,
      json: async () => ({
        data: all.slice(offset, offset + limit),
        meta: { total, limit, offset },
      }),
    });
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  process.env.API_BASE_URL = "http://localhost:8000";
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env.API_BASE_URL = originalEnv;
  vi.restoreAllMocks();
});

describe("loadAllSpeedControls availability semantics", () => {
  it("first request failed: unavailable, never live, error preserved", async () => {
    mockPagedCatalogue(250, [0], "connect ECONNREFUSED");
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("demo-fallback");
    expect(res.isDemoFallback).toBe(true);
    expect(res.controls).toEqual([]);
    expect(res.isEmpty).toBe(true);
    expect(res.isPartial).toBe(false);
    expect(res.apiError).toContain("ECONNREFUSED");
  });

  it("mid-pagination failure: real records kept but flagged partial, error preserved", async () => {
    mockPagedCatalogue(250, [200], "paged outage");
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("live");
    expect(res.isDemoFallback).toBe(false);
    expect(res.controls).toHaveLength(200);
    expect(res.total).toBe(250);
    expect(res.isPartial).toBe(true);
    expect(res.isTruncated).toBe(true);
    expect(res.apiError).toContain("paged outage");
  });

  it("full catalogue: live, complete, not partial", async () => {
    mockPagedCatalogue(250);
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("live");
    expect(res.controls).toHaveLength(250);
    expect(res.total).toBe(250);
    expect(res.isEmpty).toBe(false);
    expect(res.isPartial).toBe(false);
    expect(res.isTruncated).toBe(false);
    expect(res.apiError).toBeUndefined();
  });

  it("deduplicates exact DGT records after loading all pages and keeps direction variants", async () => {
    const first = makeItem(1);
    const sameSourceRecord = { ...first, id: "dgrad:duplicate", sourceId: "GUID_DUPLICATE" };
    const oppositeDirection = { ...sameSourceRecord, id: "dgrad:opposite", sourceId: "GUID_OPPOSITE", direction: "negative" };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [first, sameSourceRecord, oppositeDirection], meta: { total: 3, limit: 100, offset: 0 } }),
    }) as unknown as typeof fetch;

    const res = await loadAllSpeedControls();
    expect(res.controls.map((item) => item.id)).toEqual([first.id, oppositeDirection.id]);
    expect(res.total).toBe(2);
    expect(res.isTruncated).toBe(false);
  });

  it("empty catalogue with API up: live and empty, not an error", async () => {
    mockPagedCatalogue(0);
    const res = await loadAllSpeedControls();
    expect(res.mode).toBe("live");
    expect(res.isDemoFallback).toBe(false);
    expect(res.controls).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.isEmpty).toBe(true);
    expect(res.isPartial).toBe(false);
  });

  it("aborted signal: rejects without error state (cancellation is not outage)", async () => {
    mockPagedCatalogue(250);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(loadAllSpeedControls(2000, ctrl.signal)).rejects.toThrow();
    // A rejection carries no availability payload at all: callers keep
    // showing previous data instead of any error/demo state.
  });
});
