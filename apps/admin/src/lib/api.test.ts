import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, adminLogin, adminLogout, adminOverview } from "@/lib/api";

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("adminLogin", () => {
  it("posts credentials with cookies and returns the session user", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: { username: "admin" } }));
    vi.stubGlobal("fetch", fetchMock);
    const data = await adminLogin("admin", "secret");
    expect(data).toEqual({ username: "admin" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/api/v1/admin/login");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    const body = JSON.parse(init.body as string) as Record<string, string>;
    expect(body).toEqual({ username: "admin", password: "secret" });
  });

  it("maps 401 to unauthorized and connection failure to unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(401, { error: { code: "x" } })));
    const err = await adminLogin("admin", "wrong").catch((e) => e);
    expect(err).toBeInstanceOf(AdminApiError);
    expect((err as AdminApiError).code).toBe("unauthorized");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    const down = await adminLogin("admin", "x").catch((e) => e);
    expect((down as AdminApiError).code).toBe("unavailable");
  });

  it("never includes credentials in the thrown error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(401, {})));
    const err = (await adminLogin("admin", "not-the-real-test-password").catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain("not-the-real-test-password");
  });
});

describe("adminLogout", () => {
  it("posts to logout with cookies", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: { authenticated: false } }));
    vi.stubGlobal("fetch", fetchMock);
    await adminLogout();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/admin/logout");
    expect(init.credentials).toBe("include");
  });
});

describe("adminOverview", () => {
  it("returns typed dashboard data", async () => {
    const payload = {
      data: {
        api: { status: "ok", service: "nomecontroles-api", time: "2026-12-13T12:00:00Z" },
        mongo: { backend: "memory", connected: false, latencyMs: null },
        sources: [],
        counts: { incidents: 1, cameras: 2, speedControls: 3 },
      },
    };
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, payload)));
    const data = await adminOverview("nome_admin_session=abc");
    expect(data.counts).toEqual({ incidents: 1, cameras: 2, speedControls: 3 });
  });
});
