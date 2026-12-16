import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminApiError, adminLogin, adminLogout, adminOverview, adminRun, adminRuns, adminTriggerIngest } from "@/lib/api";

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

function runPayload(overrides = {}) {
  return {
    id: "abc123",
    sourceKey: "dgt_incidents_v37",
    sourceName: "DGT incidents",
    trigger: "manual",
    startedAt: "2026-12-14T12:00:00.000Z",
    finishedAt: "2026-12-14T12:00:05.000Z",
    durationMs: 5000,
    status: "ok",
    recordsProcessed: 10,
    recordsInserted: 2,
    recordsUpdated: 8,
    error: null,
    ...overrides,
  };
}

describe("adminRuns", () => {
  it("builds the query and unwraps data plus pagination meta", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        data: [runPayload()],
        meta: { generatedAt: "2026-12-14T12:00:00Z", total: 42, limit: 10, offset: 20 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const page = await adminRuns({ source: "dgt_incidents_v37", status: "ok", limit: 10, offset: 20 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/api/v1/admin/runs?source=dgt_incidents_v37&status=ok&limit=10&offset=20");
    expect(init.credentials).toBe("include");
    expect(page.runs).toHaveLength(1);
    expect(page.total).toBe(42);
    expect(page.limit).toBe(10);
    expect(page.offset).toBe(20);
  });

  it("omits empty filters from the query", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { data: [], meta: { generatedAt: "x", total: 0, limit: 20, offset: 0 } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await adminRuns({});
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/api/v1/admin/runs?limit=20&offset=0");
  });
});

describe("adminRun", () => {
  it("fetches a single run and maps 404 to not_found", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { data: runPayload() })));
    const run = await adminRun("abc123");
    expect(run.id).toBe("abc123");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(404, { error: { code: "x" } })));
    const err = (await adminRun("missing").catch((e: unknown) => e)) as AdminApiError;
    expect(err.code).toBe("not_found");
  });
});

describe("adminTriggerIngest", () => {
  it("posts to the source trigger and maps 409 to conflict", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { data: runPayload() }));
    vi.stubGlobal("fetch", fetchMock);
    const run = await adminTriggerIngest("dgt_incidents_v37");
    expect(run.trigger).toBe("manual");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/api/v1/admin/ingest/dgt_incidents_v37");
    expect(init.method).toBe("POST");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(409, { error: { code: "x" } })));
    const err = (await adminTriggerIngest("dgt_incidents_v37").catch((e: unknown) => e)) as AdminApiError;
    expect(err.code).toBe("conflict");
    expect(err.message).toMatch(/en curso/);
  });
});

describe("requestEnvelope error handling", () => {
  it("maps non-JSON error responses to a controlled http error (not unauthorized)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 502,
        text: async () => "<html>Bad Gateway</html>",
        json: async () => { throw new Error("not json"); },
      }) as unknown as Response),
    );
    const err = (await adminLogin("admin", "secret").catch((e: unknown) => e)) as AdminApiError;
    expect(err).toBeInstanceOf(AdminApiError);
    expect(err.code).toBe("http");
    expect(err.status).toBe(502);
    expect(err.message).not.toMatch(/credenciales/i);
  });

  it("maps invalid JSON success response to invalid_response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => "not-json",
        json: async () => { throw new Error("not json"); },
      }) as unknown as Response),
    );
    const err = (await adminLogin("admin", "secret").catch((e: unknown) => e)) as AdminApiError;
    expect(err).toBeInstanceOf(AdminApiError);
    expect(err.code).toBe("invalid_response");
    expect(err.message).not.toMatch(/credenciales/i);
  });

  it("maps unexpected 500 JSON error to controlled http error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, { detail: "boom" })));
    const err = (await adminLogin("admin", "secret").catch((e: unknown) => e)) as AdminApiError;
    expect(err.code).toBe("http");
    expect(err.status).toBe(500);
  });

  it("keeps 401 as unauthorized (distinct from parsing/server errors)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(401, { error: { message: "Invalid credentials" } })));
    const err = (await adminLogin("admin", "secret").catch((e: unknown) => e)) as AdminApiError;
    expect(err.code).toBe("unauthorized");
  });
});
