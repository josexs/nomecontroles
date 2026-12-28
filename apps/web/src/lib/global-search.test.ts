import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  hasSearchGeometry,
  resultDetailHref,
  resultMapHref,
  mergeSearchResults,
  searchAll,
  canonicalRoadQuery,
} from "./global-search";
import type { GlobalSearchResults } from "./global-search";

const originalFetch = global.fetch;
const originalEnv = process.env.API_BASE_URL;

function okJson(data: unknown[], total: number) {
  return { ok: true, json: async () => ({ data, meta: { total, limit: 10, offset: 0 } }) };
}

function incident(id: string, road = "A-6") {
  return {
    id, road, title: `${road} title`, description: "", location: "", province: "Madrid",
    severity: "minor", status: "active", category: "works", reportedAt: null, updatedAt: null,
    source: { name: "DGT", kind: "official" }, freshness: "live",
  };
}

function camera(id: string) {
  return {
    id, name: `cam ${id}`, road: "A-6", province: "Madrid",
    geometry: { type: "Point", coordinates: [-3.9, 40.5] },
    source: { name: "DGT", kind: "official" }, freshness: "live",
  };
}

function control(id: string) {
  return {
    id, kind: "fixed", name: `Z-40 ${id}`, road: "Z-40", province: "Zaragoza",
    geometry: { type: "Point", coordinates: [-0.9, 41.6] },
    source: { name: "DGT", kind: "official" }, freshness: "live",
  };
}

beforeEach(() => {
  process.env.API_BASE_URL = "http://localhost:8000";
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env.API_BASE_URL = originalEnv;
  vi.restoreAllMocks();
});

describe("searchAll", () => {
  it("queries every category with the same text and groups results", async () => {
    const calls: string[] = [];
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/incidents?")) return Promise.resolve(okJson([incident("i1")], 1));
      if (url.includes("/cameras?")) return Promise.resolve(okJson([camera("c1"), camera("c2")], 2));
      return Promise.resolve(okJson([control("s1")], 1));
    }) as unknown as typeof fetch;

    const res = await searchAll("A-6");
    expect(res.incidents.items.map((i) => i.id)).toEqual(["i1"]);
    expect(res.cameras.items.map((i) => i.id)).toEqual(["c1", "c2"]);
    expect(res.speedControls.items.map((i) => i.id)).toEqual(["s1"]);
    for (const url of calls) expect(url).toContain("road=A-6");
    expect(new Set(calls.map((u) => u.split("?")[0])).size).toBe(3);
  });

  it("uses exact road filters for road-shaped searches and free text otherwise", async () => {
    const calls: string[] = [];
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      calls.push(String(input));
      return Promise.resolve(okJson([], 0));
    }) as unknown as typeof fetch;

    expect(canonicalRoadQuery("a6")).toBe("A-6");
    expect(canonicalRoadQuery("AP-7")).toBe("AP-7");
  expect(canonicalRoadQuery("n 340")).toBe("N-340");
    expect(canonicalRoadQuery("Móstoles")).toBeNull();

    await searchAll("a6");
    expect(calls.every((url) => url.includes("road=A-6"))).toBe(true);
    calls.length = 0;
    await searchAll("Móstoles");
    expect(calls.every((url) => url.includes("q=M%C3%B3stoles"))).toBe(true);
  });

  it("keeps available categories when one fails (partial availability)", async () => {
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = String(input);
      if (url.includes("/cameras?")) return Promise.reject(new Error("cameras down"));
      if (url.includes("/incidents?")) return Promise.resolve(okJson([incident("i1")], 1));
      return Promise.resolve(okJson([], 0));
    }) as unknown as typeof fetch;

    const res = await searchAll("A-6");
    expect(res.incidents.mode).toBe("live");
    expect(res.cameras.mode).not.toBe("live");
    expect(res.cameras.items).toEqual([]);
    expect(res.cameras.error).toContain("cameras down");
    // Other categories are unaffected.
    expect(res.speedControls.mode).toBe("live");
  });

  it("reports empty results per category without inventing any", async () => {
    global.fetch = vi.fn().mockResolvedValue(okJson([], 0)) as unknown as typeof fetch;
    const res = await searchAll("zzz-sin-resultados");
    expect(res.incidents.items).toEqual([]);
    expect(res.cameras.items).toEqual([]);
    expect(res.speedControls.items).toEqual([]);
    expect(res.incidents.total).toBe(0);
  });

  it("requests later result blocks with the requested offset", async () => {
    const calls: string[] = [];
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/incidents?")) return Promise.resolve(okJson([incident("page-2")], 25));
      if (url.includes("/cameras?")) return Promise.resolve(okJson([camera("page-2")], 25));
      return Promise.resolve(okJson([control("page-2")], 25));
    }) as unknown as typeof fetch;

    const res = await searchAll("A-6", undefined, 10, 10);
    expect(calls).toHaveLength(3);
    expect(calls.every((url) => url.includes("offset=10"))).toBe(true);
    expect(res.incidents.hasMore).toBe(true);
    expect(res.cameras.hasMore).toBe(true);
    expect(res.speedControls.hasMore).toBe(true);
  });

  it("merges later blocks, keeps ranking and reports a unique final total", () => {
    const previous = {
      incidents: { items: [incident("i1")], total: 2, mode: "live", hasMore: true },
      cameras: { items: [camera("c1")], total: 2, mode: "live", hasMore: true },
      speedControls: { items: [control("s1")], total: 2, mode: "live", hasMore: true },
    } as unknown as GlobalSearchResults;
    const next = {
      incidents: { items: [incident("i2")], total: 2, mode: "live", hasMore: false },
      cameras: { items: [camera("c2")], total: 2, mode: "live", hasMore: false },
      speedControls: { items: [{ ...control("s2"), geometry: { type: "Point", coordinates: [-0.8, 41.6] } }], total: 2, mode: "live", hasMore: false },
    } as unknown as GlobalSearchResults;

    const merged = mergeSearchResults(previous, next, "A-6");
    expect(merged.incidents.items.map((item) => item.id)).toEqual(["i1", "i2"]);
    expect(merged.cameras.items.map((item) => item.id)).toEqual(["c1", "c2"]);
    expect(merged.speedControls.items.map((item) => item.id)).toEqual(["s1", "s2"]);
    expect(merged.incidents.total).toBe(2);
    expect(merged.cameras.hasMore).toBe(false);
  });

  it("hides exact source duplicates in search without merging opposite directions", async () => {
    const radar = {
      ...control("dgrad:one"),
      sourceId: "GUID_ONE",
      name: "Radar fijo A-6 · km 452,3",
      road: "A-6",
      kilometerPoint: 452.27,
      direction: "negative",
    };
    const sameRadar = { ...radar, id: "dgrad:two", sourceId: "GUID_TWO" };
    const reverseRadar = { ...radar, id: "dgrad:three", sourceId: "GUID_THREE", direction: "positive" };
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = String(input);
      if (url.includes("/cameras?")) return Promise.resolve(okJson([], 0));
      if (url.includes("/incidents?")) return Promise.resolve(okJson([], 0));
      return Promise.resolve(okJson([radar, sameRadar, reverseRadar], 3));
    }) as unknown as typeof fetch;

    const res = await searchAll("A-6");
    expect(res.speedControls.items.map((item) => item.id)).toEqual(["dgrad:one", "dgrad:three"]);
    expect(res.speedControls.total).toBe(2);
  });

  it("an aborted search rejects instead of producing an outage state", async () => {
    global.fetch = vi.fn().mockImplementation((_input: unknown, init?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      });
    }) as unknown as typeof fetch;
    const ctrl = new AbortController();
    const pending = searchAll("A-6", ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toThrow();
  });
});

describe("result navigation helpers", () => {
  it("routes each category to its own detail surface", () => {
    expect(resultDetailHref("incidents", "a/b")).toBe("/incidencias/a%2Fb");
    expect(resultDetailHref("cameras", "dgtcam:1")).toBe("/camaras?camara=dgtcam%3A1");
    expect(resultDetailHref("speedControls", "dgrad:x")).toBe("/controles?control=dgrad%3Ax");
    expect(resultMapHref("dgrad:x")).toBe("/mapa?centrar=dgrad%3Ax");
  });

  it("only links to the map with plottable geometry", () => {
    expect(hasSearchGeometry(camera("c1"))).toBe(true);
    expect(hasSearchGeometry(control("s1"))).toBe(true);
    expect(hasSearchGeometry({ geometry: null })).toBe(false);
    expect(hasSearchGeometry({})).toBe(false);
    expect(hasSearchGeometry({ geometry: { type: "Point", coordinates: [] } })).toBe(false);
    expect(hasSearchGeometry({ geometry: { type: "LineString", coordinates: [[-1, 41], [-2, 42]] } })).toBe(true);
    expect(hasSearchGeometry({ geometry: { type: "LineString", coordinates: [] } })).toBe(false);
    expect(hasSearchGeometry({ geometry: { type: "Polygon", coordinates: [] } })).toBe(false);
  });
});
