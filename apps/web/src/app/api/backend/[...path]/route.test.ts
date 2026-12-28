import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const originalFetch = global.fetch;
const originalApiUrl = process.env.API_BASE_URL;
const originalPublicUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

function request(path: string, query = ""): Request {
  return new Request(`https://nomecontroles.test/api/backend/${path}${query}`);
}

beforeEach(() => {
  process.env.API_BASE_URL = "https://api.test";
  delete process.env.NEXT_PUBLIC_API_BASE_URL;
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env.API_BASE_URL = originalApiUrl;
  process.env.NEXT_PUBLIC_API_BASE_URL = originalPublicUrl;
  vi.restoreAllMocks();
});

describe("GET /api/backend/[...path]", () => {
  it("forwards a whitelisted public API query upstream without exposing CORS to the browser", async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response('{"data":[],"meta":{"total":0}}', {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

    const response = await GET(request("api/v1/incidents", "?q=A-6&limit=5"), { params: Promise.resolve({ path: ["api", "v1", "incidents"] }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [], meta: { total: 0 } });
    expect(global.fetch).toHaveBeenCalledOnce();
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toBe("https://api.test/api/v1/incidents?q=A-6&limit=5");
    expect(init.cache).toBe("no-store");
  });

  it("forwards routes, status and health used by browser recovery and navigation", async () => {
    global.fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 }))) as unknown as typeof fetch;
    for (const segments of [["api", "v1", "routes"], ["api", "v1", "status"], ["health"]]) {
      const response = await GET(request(segments.join("/")), { params: Promise.resolve({ path: segments }) });
      expect(response.status).toBe(200);
    }
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it("rejects non-whitelisted admin or unknown upstream paths", async () => {
    const spy = vi.fn();
    global.fetch = spy as unknown as typeof fetch;
    for (const segments of [["api", "v1", "admin", "overview"], ["api", "v1", "geocode"], ["..", "health"]]) {
      const response = await GET(request(segments.join("/")), { params: Promise.resolve({ path: segments }) });
      expect(response.status).toBe(404);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns 502 when the upstream service cannot be reached", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("connect failed")) as unknown as typeof fetch;
    const response = await GET(request("api/v1/incidents"), { params: Promise.resolve({ path: ["api", "v1", "incidents"] }) });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Servicio de datos no disponible" });
  });
});
