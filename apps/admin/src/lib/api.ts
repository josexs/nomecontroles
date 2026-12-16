import type { AdminOverview } from "@/lib/status";

export const SESSION_COOKIE = "nome_admin_session";

const BROWSER_DEFAULT_BASE_URL = "http://127.0.0.1:8000";

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function stripTrailingSlashes(url: string): string {
  const stripped = url.replace(/\/+$/, "");
  return stripped === "" ? "/" : stripped;
}

function requireAbsoluteHttpUrl(raw: string | undefined, name: string): string {
  if (!raw || raw.trim() === "") {
    throw new AdminApiError(
      0,
      "unavailable",
      `Falta ${name} en el servidor: configura una URL absoluta http(s).`,
    );
  }
  let protocol: string;
  try {
    protocol = new URL(raw).protocol;
  } catch {
    throw new AdminApiError(0, "unavailable", `${name} no es una URL válida.`);
  }
  if (protocol !== "http:" && protocol !== "https:") {
    throw new AdminApiError(0, "unavailable", `${name} debe usar http o https.`);
  }
  return stripTrailingSlashes(raw);
}

export function joinBaseUrlPath(base: string, path: string): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  if (!base || base === "/") return p;
  const b = base.endsWith("/") ? base.slice(0, -1) : base;
  // Avoid double-prefix when a same-origin base is already the leading
  // segment of the path (e.g. base="/api", path="/api/v1/admin/login").
  if (p === b || p.startsWith(`${b}/`)) return p;
  return `${b}${p}`;
}

export function apiBaseUrl(): string {
  if (isBrowser()) {
    // Browser: same-origin (empty/"/") or an absolute base URL. The
    // NEXT_PUBLIC_* var is statically embedded; safe for the client bundle.
    // An explicit empty string means "same-origin, no prefix" (the API paths
    // already carry /api/v1/...). Unset falls back to local dev default only.
    const env = process.env.NEXT_PUBLIC_API_BASE_URL;
    if (env === undefined) {
      if (process.env.NODE_ENV === "production") {
        throw new AdminApiError(
          0,
          "unavailable",
          "Configuración inválida: NEXT_PUBLIC_API_BASE_URL no está definido en el build de producción.",
        );
      }
      return stripTrailingSlashes(BROWSER_DEFAULT_BASE_URL);
    }
    const raw = env.trim();
    if (raw === "" || raw === "/") return "";
    return stripTrailingSlashes(raw);
  }
  // Server (SSR): absolute backend URL only. Read at runtime from a
  // non-public variable, so the value is never inlined into the client
  // bundle (only NEXT_PUBLIC_* vars are statically embedded). No silent
  // fallback to a relative URL: Node fetch would throw and the dashboard
  // would bounce to /login in a loop.
  return requireAbsoluteHttpUrl(process.env.API_INTERNAL_URL, "API_INTERNAL_URL");
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: "unauthorized" | "forbidden" | "rate_limited" | "conflict" | "not_found" | "unavailable" | "http" | "invalid_response";

  constructor(status: number, code: AdminApiError["code"], message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface Envelope<T> {
  data: T;
  meta: { generatedAt: string; total: number | null; limit: number | null; offset: number | null };
}

async function readJsonSafe(res: Response): Promise<unknown | null> {
  try {
    const anyRes = res as unknown as { text?: () => Promise<string>; json?: () => Promise<unknown> };
    if (typeof anyRes.text === "function") {
      const text = await anyRes.text();
      if (!text) return null;
      return JSON.parse(text) as unknown;
    }
    if (typeof anyRes.json === "function") {
      return await anyRes.json();
    }
    return null;
  } catch {
    return null;
  }
}

function messageFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const rec = body as Record<string, unknown>;
  const err = rec.error;
  if (err && typeof err === "object") {
    const msg = (err as Record<string, unknown>).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  const detail = rec.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  return null;
}

async function requestEnvelope<T>(path: string, init?: RequestInit, cookie?: string): Promise<Envelope<T>> {
  // Resolve outside try: configuration errors (missing/invalid base URL)
  // must propagate with their explicit message, never masked as "unavailable".
  const url = joinBaseUrlPath(apiBaseUrl(), path);
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      cache: "no-store",
      // Forward the session cookie on SSR; ignored in the browser (it uses
      // the cookie jar via `credentials`).
      headers: {
        "content-type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(init?.headers ?? {}),
      },
      credentials: "include",
    });
  } catch (err) {
    // Never mask a configuration error as "API unavailable".
    if (err instanceof AdminApiError) throw err;
    throw new AdminApiError(0, "unavailable", "No se pudo contactar con la API");
  }

  if (!res.ok) {
    const body = await readJsonSafe(res);
    const serverMsg = messageFromBody(body);
    if (res.status === 401) throw new AdminApiError(401, "unauthorized", serverMsg ?? "Sesión no válida");
    if (res.status === 403) throw new AdminApiError(403, "forbidden", serverMsg ?? "Acceso denegado");
    if (res.status === 404) throw new AdminApiError(404, "not_found", serverMsg ?? "Registro no encontrado");
    if (res.status === 409) throw new AdminApiError(409, "conflict", serverMsg ?? "Ya hay una ingesta en curso para esta fuente");
    if (res.status === 429) throw new AdminApiError(429, "rate_limited", "Demasiados intentos. Espera unos minutos.");
    if (res.status === 503) throw new AdminApiError(503, "unavailable", serverMsg ?? "Servicio no disponible");
    if (res.status >= 500) throw new AdminApiError(res.status, "http", "La API devolvió un error");
    throw new AdminApiError(res.status, "http", serverMsg ?? "La solicitud no se pudo completar");
  }

  const body = await readJsonSafe(res);
  if (!body || typeof body !== "object" || !("data" in (body as Record<string, unknown>))) {
    throw new AdminApiError(res.status, "invalid_response", "La API devolvió una respuesta no válida");
  }
  return body as Envelope<T>;
}

async function request<T>(path: string, init?: RequestInit, cookie?: string): Promise<T> {
  return (await requestEnvelope<T>(path, init, cookie)).data;
}

export function adminLogin(username: string, password: string): Promise<{ username: string }> {
  return request<{ username: string }>("/api/v1/admin/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function adminLogout(): Promise<void> {
  return request("/api/v1/admin/logout", { method: "POST" }).then(() => undefined);
}

export function adminMe(cookie?: string): Promise<{ username: string }> {
  return request<{ username: string }>("/api/v1/admin/me", undefined, cookie);
}

export function adminOverview(cookie?: string): Promise<AdminOverview> {
  return request<AdminOverview>("/api/v1/admin/overview", undefined, cookie);
}

export interface AdminRun {
  id: string;
  sourceKey: string;
  sourceName: string;
  trigger: "scheduled" | "manual" | string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  status: "running" | "ok" | "error" | string;
  recordsProcessed: number | null;
  recordsInserted: number | null;
  recordsUpdated: number | null;
  error: string | null;
}

export interface AdminRunsPage {
  runs: AdminRun[];
  total: number;
  limit: number;
  offset: number;
}

export async function adminRuns(
  params?: {
    source?: string;
    status?: string;
    limit?: number;
    offset?: number;
  },
  cookie?: string,
): Promise<AdminRunsPage> {
  const query = new URLSearchParams();
  if (params?.source) query.set("source", params.source);
  if (params?.status) query.set("status", params.status);
  query.set("limit", String(params?.limit ?? 20));
  query.set("offset", String(params?.offset ?? 0));
  const envelope = await requestEnvelope<AdminRun[]>(`/api/v1/admin/runs?${query.toString()}`, undefined, cookie);
  return {
    runs: envelope.data,
    total: envelope.meta.total ?? 0,
    limit: envelope.meta.limit ?? params?.limit ?? 20,
    offset: envelope.meta.offset ?? params?.offset ?? 0,
  };
}

export function adminRun(id: string, cookie?: string): Promise<AdminRun> {
  return request<AdminRun>(`/api/v1/admin/runs/${encodeURIComponent(id)}`, undefined, cookie);
}

export function adminTriggerIngest(sourceKey: string, cookie?: string): Promise<AdminRun> {
  return request<AdminRun>(`/api/v1/admin/ingest/${encodeURIComponent(sourceKey)}`, {
    method: "POST",
  }, cookie);
}
