import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";
import { resetGeocodeStateForTests } from "./state";

const originalFetch = global.fetch;
const originalUrl = process.env.ROUTING_PHOTON_URL;

function photonResponse(features: unknown[], status = 200): Response {
  return new Response(JSON.stringify({ features }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function feature(name: string, coordinates: [number, number], overrides: Record<string, unknown> = {}) {
  return {
    properties: {
      osm_type: "R",
      osm_id: overrides.osm_id ?? name.length * 1000 + coordinates[0] * 10,
      osm_key: "place",
      osm_value: "city",
      name,
      city: name,
      state: overrides.state ?? "España",
      country: "España",
      countrycode: "ES",
      ...overrides,
    },
    geometry: { coordinates },
  };
}

function mockPhotonByBox(peninsula: unknown[], canarias: unknown[] = []) {
  global.fetch = vi.fn().mockImplementation((input: unknown) => {
    const url = new URL(String(input));
    return Promise.resolve(photonResponse(url.searchParams.get("bbox")?.startsWith("-9.5") ? peninsula : canarias));
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  process.env.ROUTING_PHOTON_URL = "https://photon.test";
  resetGeocodeStateForTests();
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env.ROUTING_PHOTON_URL = originalUrl;
  resetGeocodeStateForTests();
  vi.restoreAllMocks();
});

describe("GET /api/geocode", () => {
  it("returns selectable suggestions for an arbitrary Spanish locality", async () => {
    const mostoles = feature("Móstoles", [-3.8649214, 40.3238525], {
      osm_type: "R",
      osm_id: 340288,
      state: "Comunidad de Madrid",
    });
    mockPhotonByBox([mostoles]);

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=M%C3%B3stoles&limit=5"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data).toEqual([{
      id: "osm:R:340288",
      name: "Móstoles",
      detail: "Móstoles, Comunidad de Madrid, España",
      lat: 40.3238525,
      lon: -3.8649214,
      kind: "locality",
      source: { name: "Photon (Komoot) geocoder", kind: "demo", url: "https://photon.komoot.io/" },
    }]);
    expect(body.meta.coverage).toBe("complete");
    expect(response.headers.get("x-geocode-cache")).toBe("miss");
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps suggestions from a surviving region and reports partial coverage", async () => {
    const mostoles = feature("Móstoles", [-3.86, 40.32], { osm_id: 1, osm_value: "town" });
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = new URL(String(input));
      return Promise.resolve(url.searchParams.get("bbox")?.startsWith("-18.5")
        ? photonResponse([], 503)
        : photonResponse([mostoles]));
    }) as unknown as typeof fetch;

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=M%C3%B3stoles"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data[0].name).toBe("Móstoles");
    expect(body.meta).toEqual({ coverage: "partial", failedZones: ["canarias"] });
  });

  it("does not cache partial coverage, so retry can recover a failed zone", async () => {
    const mostoles = feature("Móstoles", [-3.86, 40.32], { osm_id: 1 });
    let canariasFails = true;
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = new URL(String(input));
      const isCanarias = url.searchParams.get("bbox")?.startsWith("-18.5");
      return Promise.resolve(isCanarias && canariasFails ? photonResponse([], 503) : photonResponse([mostoles]));
    }) as unknown as typeof fetch;
    const url = "https://nomecontroles.test/api/geocode?q=retry-mostoles";

    const first = await GET(new Request(url));
    expect((await first.json()).meta.coverage).toBe("partial");
    canariasFails = false;
    const second = await GET(new Request(url));
    const secondBody = await second.json();
    expect(second.status).toBe(200);
    expect(secondBody.meta.coverage).toBe("complete");
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it("filters out Portuguese border localities instead of presenting them as Spanish", async () => {
    mockPhotonByBox([
      feature("Valença", [-8.645, 42.03], { country: "Portugal", countrycode: "PT", state: "Viana do Castelo" }),
    ]);

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=Valen%C3%A7a"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data).toEqual([]);
  });

  it("interleaves Canary results before applying the response limit", async () => {
    mockPhotonByBox(
      [feature("Madrid", [-3.7, 40.4], { osm_id: 1 }), feature("Alcalá de Henares", [-3.36, 40.48], { osm_id: 2 })],
      [feature("Las Palmas de Gran Canaria", [-15.43, 28.12], { osm_id: 3 })],
    );

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=a&limit=2"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.map((place: { name: string }) => place.name)).toEqual(["Madrid", "Las Palmas de Gran Canaria"]);
  });

  it("collapses indistinguishable repeated place suggestions", async () => {
    const barranquillo = (osmId: number) => feature("Barranquillo de Valencia", [-15.62, 28.05], {
      osm_type: "W",
      osm_id: osmId,
      osm_key: "waterway",
      osm_value: "stream",
      city: "Santa María de Guía de Gran Canaria",
      state: "Las Palmas",
    });
    mockPhotonByBox([], [barranquillo(1), barranquillo(2), barranquillo(3)]);

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=Valen%C3%A7a&limit=5"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.map((place: { name: string }) => place.name)).toEqual(["Barranquillo de Valencia"]);
  });

  it("keeps distinct distant destinations that only share the visible label", async () => {
    const first = feature("La Vega", [-15.62, 28.05], { osm_id: 10 });
    const second = feature("La Vega", [-15.42, 28.05], { osm_id: 11 });
    mockPhotonByBox([], [first, second]);

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=La%20Vega&limit=5"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(2);
    expect(body.data[0].detail).toContain("Zona aprox. lat 28,050, lon -15,620");
    expect(body.data[1].detail).toContain("Zona aprox. lat 28,050, lon -15,420");
    expect(body.data[0].detail).not.toBe(body.data[1].detail);
  });

  it("serves a repeated query from cache without calling Photon again inside the TTL", async () => {
    mockPhotonByBox([feature("Móstoles", [-3.86, 40.32], { osm_id: 1 })]);
    const url = "https://nomecontroles.test/api/geocode?q=cache-mostoles&limit=5";

    const first = await GET(new Request(url));
    const second = await GET(new Request(url));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.headers.get("x-geocode-cache")).toBe("miss");
    expect(second.headers.get("x-geocode-cache")).toBe("hit");
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("does not spend rate-limit quota on cached autocomplete responses", async () => {
    mockPhotonByBox([feature("Móstoles", [-3.86, 40.32], { osm_id: 1 })]);
    const url = "https://nomecontroles.test/api/geocode?q=cache-rate-limit&limit=5";
    const init = { headers: { "x-forwarded-for": "203.0.113.10" } };

    for (let index = 0; index < 65; index += 1) {
      const response = await GET(new Request(url, init));
      expect(response.status).toBe(200);
    }
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("applies a light per-IP rate limit to uncached provider lookups", async () => {
    mockPhotonByBox([feature("Móstoles", [-3.86, 40.32], { osm_id: 1 })]);
    const init = { headers: { "x-forwarded-for": "203.0.113.11" } };

    for (let index = 0; index < 60; index += 1) {
      const response = await GET(new Request(`https://nomecontroles.test/api/geocode?q=rate-limit-${index}&limit=5`, init));
      expect(response.status).toBe(200);
    }
    const limited = await GET(new Request("https://nomecontroles.test/api/geocode?q=rate-limit-60&limit=5", init));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });

  it("returns a clear unavailable response when both provider regions fail", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("upstream unavailable")) as unknown as typeof fetch;
    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=M%C3%B3stoles"));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Geocoder unavailable" });
  });

  it("rejects empty or overlong queries before contacting Photon", async () => {
    const spy = vi.fn();
    global.fetch = spy as unknown as typeof fetch;
    const empty = await GET(new Request("https://nomecontroles.test/api/geocode?q=%20%20"));
    const long = await GET(new Request(`https://nomecontroles.test/api/geocode?q=${"x".repeat(201)}`));
    expect(empty.status).toBe(400);
    expect(long.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });
});
