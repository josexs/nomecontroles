import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatRouteDistance, formatRouteDuration, formatRoutePlaceKind, getPlaces, getRoute } from "./routing";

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

describe("formatRoutePlaceKind", () => {
  it("translates geocoder kinds shown in suggestions", () => {
    expect(formatRoutePlaceKind("locality")).toBe("Localidad");
    expect(formatRoutePlaceKind("road")).toBe("Carretera");
    expect(formatRoutePlaceKind("place")).toBe("Lugar");
  });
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

  it("queries the same-origin geocoder route for localities outside the frequent-city list", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ id: "osm:R:340288", name: "Móstoles", detail: "Comunidad de Madrid, España", lat: 40.3238, lon: -3.8649, kind: "locality", source: { name: "Photon", kind: "demo" } }],
        meta: { coverage: "complete" },
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const res = await getPlaces("Móstoles");
    expect(res.items[0].name).toBe("Móstoles");
    expect(res.fallback).toBeUndefined();
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/geocode?q=M%C3%B3stoles&limit=5");
  });

  it("returns empty without error on blank query and no fetch", async () => {
    const spy = vi.fn();
    global.fetch = spy as unknown as typeof fetch;
    const res = await getPlaces("   ");
    expect(res).toEqual({ items: [] });
    expect(spy).not.toHaveBeenCalled();
  });

  it("falls back to local frequent places when provider fails", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("geocoder down")) as unknown as typeof fetch;
    const res = await getPlaces("Zaragoza");
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items[0].name).toBe("Zaragoza");
    expect(res.fallback).toBe(true);
    expect(res.error).toContain("no está disponible");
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

  it("returns partial coverage warning when backend reports partial coverage", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({
        data: [{ id: "1", name: "Zaragoza", detail: "Aragón", lat: 41.65, lon: -0.88, kind: "locality", source: { name: "Photon", kind: "demo" } }],
        meta: { coverage: "partial", failedZones: ["canarias"] },
      }),
    }) as unknown as typeof fetch;
    const res = await getPlaces("Zaragoza");
    expect(res.items[0].name).toBe("Zaragoza");
    expect(res.partial).toBe(true);
    expect(res.error).toContain("parciales");
    expect(res.error).toContain("Canarias");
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
    expect(res.error).toBe("El servicio de rutas no está disponible temporalmente");
    expect(res.error).not.toContain("502");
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
