import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, adminLogin, adminLogout, adminMe, apiBaseUrl, joinBaseUrlPath } from "@/lib/api";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Simulate SSR: hide `window` so apiBaseUrl() takes the server branch. */
function asServer() {
  vi.stubGlobal("window", undefined);
}

describe("apiBaseUrl in browser", () => {
  it("uses the same-origin rewrite path verbatim", () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "/api");
    expect(apiBaseUrl()).toBe("/api");
  });

  it("keeps the local dev default when unset", () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", undefined as unknown as string);
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    expect(apiBaseUrl()).toBe("http://127.0.0.1:8000");
  });

  it("fails clearly in production when NEXT_PUBLIC_API_BASE_URL is missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    expect(() => apiBaseUrl()).toThrow(AdminApiError);
    expect(() => apiBaseUrl()).toThrow(/NEXT_PUBLIC_API_BASE_URL/);
  });

  it("strips trailing slashes", () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "/api///");
    expect(apiBaseUrl()).toBe("/api");
  });
});

describe("joinBaseUrlPath", () => {
  it("avoids double /api prefix when base is /api and path already includes /api/", () => {
    expect(joinBaseUrlPath("/api", "/api/v1/admin/login")).toBe("/api/v1/admin/login");
  });

  it("keeps same-origin relative path when base is empty or slash", () => {
    expect(joinBaseUrlPath("", "/api/v1/admin/me")).toBe("/api/v1/admin/me");
    expect(joinBaseUrlPath("/", "/api/v1/admin/me")).toBe("/api/v1/admin/me");
  });

  it("joins absolute base and path without double slashes", () => {
    expect(joinBaseUrlPath("https://api.internal.example:8000/", "/api/v1/admin/me")).toBe(
      "https://api.internal.example:8000/api/v1/admin/me",
    );
  });
});

describe("apiBaseUrl on server (SSR)", () => {
  it("uses the absolute internal URL", () => {
    asServer();
    vi.stubEnv("API_INTERNAL_URL", "https://api.internal.example:8000/");
    expect(apiBaseUrl()).toBe("https://api.internal.example:8000");
  });

  it("fails explicitly when the variable is missing", async () => {
    asServer();
    vi.stubEnv("API_INTERNAL_URL", "");
    delete process.env.API_INTERNAL_URL;
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: { username: "admin" } }));
    vi.stubGlobal("fetch", fetchMock);
    const err = (await adminMe("nome_admin_session=abc").catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(AdminApiError);
    expect((err as AdminApiError).code).toBe("unavailable");
    expect(err.message).toContain("API_INTERNAL_URL");
    // Regression guard: never attempt a relative fetch from Node (it would
    // throw inside fetch and bounce the dashboard to /login in a loop).
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects relative URLs", () => {
    asServer();
    vi.stubEnv("API_INTERNAL_URL", "/api");
    expect(() => apiBaseUrl()).toThrowError(/API_INTERNAL_URL/);
  });

  it("rejects disallowed protocols", () => {
    asServer();
    for (const bad of ["ftp://api.internal.example/", "file:///etc/passwd", "javascript:alert(1)"]) {
      vi.stubEnv("API_INTERNAL_URL", bad);
      expect(() => apiBaseUrl()).toThrowError(/http o https/);
    }
  });

  it("rejects malformed URLs", () => {
    asServer();
    vi.stubEnv("API_INTERNAL_URL", "https://");
    expect(() => apiBaseUrl()).toThrowError(AdminApiError);
  });
});

describe("browser request behaviour", () => {
  it("does not double-prefix /api when NEXT_PUBLIC_API_BASE_URL=/api", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "/api");
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: { username: "admin" } }));
    vi.stubGlobal("fetch", fetchMock);
    await adminLogin("admin", "secret");
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/admin/login");
  });
});

describe("SSR request behaviour", () => {
  it("forwards the session cookie to the absolute backend URL", async () => {
    asServer();
    vi.stubEnv("API_INTERNAL_URL", "https://api.internal.example:8000");
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: { username: "admin" } }));
    vi.stubGlobal("fetch", fetchMock);
    await adminMe("nome_admin_session=abc123");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.internal.example:8000/api/v1/admin/me");
    expect((init.headers as Record<string, string>)["Cookie"]).toBe("nome_admin_session=abc123");
    expect(init.credentials).toBe("include");
  });

  it("posts login/logout JSON from the server without changing the contract", async () => {
    asServer();
    vi.stubEnv("API_INTERNAL_URL", "https://api.internal.example:8000");
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: { username: "admin" } }));
    vi.stubGlobal("fetch", fetchMock);
    await adminLogin("admin", "secret");
    const [loginUrl, loginInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(loginUrl).toBe("https://api.internal.example:8000/api/v1/admin/login");
    expect(JSON.parse(loginInit.body as string)).toEqual({ username: "admin", password: "secret" });

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { authenticated: false } }));
    await adminLogout();
    const [logoutUrl, logoutInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(logoutUrl).toBe("https://api.internal.example:8000/api/v1/admin/logout");
    expect(logoutInit.method).toBe("POST");
  });
});
