import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatRouteDistance, formatRouteDuration, getPlaces, getRoute } from "./routing";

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

describe("getPlaces", () => {
  it("returns normalized places", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ id: "osm:N:1", name: "Zaragoza", detail: "Zaragoza, Aragón", lat: 41.65, lon: -0.88, kind: "locality", source: { name: "Photon", kind: "official" } }],
      }),
    }) as unknown as typeof fetch;
    const res = await getPlaces("Zaragoza");
    expect(res.items).toHaveLength(1);
    expect(res.items[0].lat).toBe(41.65);
    expect(res.error).toBeUndefined();
  });

  it("returns empty without error on blank query and no fetch", async () => {
    const spy = vi.fn();
    global.fetch = spy as unknown as typeof fetch;
    const res = await getPlaces("   ");
    expect(res).toEqual({ items: [] });
    expect(spy).not.toHaveBeenCalled();
  });

  it("surfaces provider failures as error (never fake places)", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("geocoder down")) as unknown as typeof fetch;
    const res = await getPlaces("Zaragoza");
    expect(res.items).toEqual([]);
    expect(res.error).toContain("geocoder down");
  });

  it("aborted autocomplete rejects (superseded keystrokes are not errors)", async () => {
    global.fetch = vi.fn().mockImplementation((_input: unknown, init?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      });
    }) as unknown as typeof fetch;
    const ctrl = new AbortController();
    const pending = getPlaces("Zar", ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toThrow();
  });
});

describe("getRoute", () => {
  it("returns the provider route geometry and estimates", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: { distanceM: 1000, durationS: 120, geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] }, waypoints: [[0, 0], [1, 1]], source: { name: "OSRM", kind: "official" } },
      }),
    }) as unknown as typeof fetch;
    const res = await getRoute({ lon: 0, lat: 0 }, { lon: 1, lat: 1 });
    expect(res.route?.distanceM).toBe(1000);
    expect(res.error).toBeUndefined();
  });

  it("surfaces routing failures as error (never fake geometry)", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 502 }) as unknown as typeof fetch;
    const res = await getRoute({ lon: 0, lat: 0 }, { lon: 1, lat: 1 });
    expect(res.route).toBeNull();
    expect(res.error).toContain("502");
  });
});

describe("route formatting", () => {
  it("formats human distance and duration without invented precision", () => {
    expect(formatRouteDistance(356700)).toMatch(/356,7 km/);
    expect(formatRouteDuration(14460)).toBe("4 h 01 min");
    expect(formatRouteDuration(300)).toBe("5 min");
    expect(formatRouteDistance(NaN)).toBe("—");
    expect(formatRouteDuration(-1)).toBe("—");
  });
});
