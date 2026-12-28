import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const originalFetch = global.fetch;
const originalUrl = process.env.ROUTING_PHOTON_URL;

function photonResponse(features: unknown[], status = 200): Response {
  return new Response(JSON.stringify({ features }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  process.env.ROUTING_PHOTON_URL = "https://photon.test";
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env.ROUTING_PHOTON_URL = originalUrl;
  vi.restoreAllMocks();
});

describe("GET /api/geocode", () => {
  it("returns selectable suggestions for an arbitrary Spanish locality", async () => {
    const feature = {
      properties: {
        osm_type: "R",
        osm_id: 340288,
        osm_key: "place",
        osm_value: "city",
        name: "Móstoles",
        city: "Móstoles",
        state: "Comunidad de Madrid",
        country: "España",
      },
      geometry: { coordinates: [-3.8649214, 40.3238525] },
    };
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = new URL(String(input));
      return Promise.resolve(photonResponse(url.searchParams.get("bbox")?.startsWith("-9.5") ? [feature] : []));
    }) as unknown as typeof fetch;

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
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps suggestions from a surviving region and reports partial coverage", async () => {
    const feature = {
      properties: { osm_type: "R", osm_id: 1, osm_key: "place", osm_value: "town", name: "Móstoles" },
      geometry: { coordinates: [-3.86, 40.32] },
    };
    global.fetch = vi.fn().mockImplementation((input: unknown) => {
      const url = new URL(String(input));
      return Promise.resolve(url.searchParams.get("bbox")?.startsWith("-18.5")
        ? photonResponse([], 503)
        : photonResponse([feature]));
    }) as unknown as typeof fetch;

    const response = await GET(new Request("https://nomecontroles.test/api/geocode?q=M%C3%B3stoles"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data[0].name).toBe("Móstoles");
    expect(body.meta).toEqual({ coverage: "partial", failedZones: ["canarias"] });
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
