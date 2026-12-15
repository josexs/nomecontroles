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
    // already carry /api/v1/...). Unset falls back to local dev default.
    const env = process.env.NEXT_PUBLIC_API_BASE_URL;
    const raw = (env ?? BROWSER_DEFAULT_BASE_URL).trim();
    if (env !== undefined && raw === "") return "";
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
  readonly code: "unauthorized" | "forbidden" | "rate_limited" | "conflict" | "not_found" | "unavailable" | "http";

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

async function requestEnvelope<T>(path: string, init?: RequestInit, cookie?: string): Promise<Envelope<T>> {
  // Resolve outside try: configuration errors (missing/invalid base URL)
  // must propagate with their explicit message, never masked as "unavailable".
  const url = joinBaseUrlPath(apiBaseUrl(), path);
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      // Session cookie lives on the API origin; the admin origin must be in
      // the backend CORS_ORIGINS for this to work in a browser.
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch {
    throw new AdminApiError(0, "unavailable", "No se pudo contactar con la API");
  }
  if (res.status === 401) throw new AdminApiError(401, "unauthorized", "Sesión no válida");
  if (res.status === 403) throw new AdminApiError(403, "forbidden", "Acceso denegado");
  if (res.status === 404) throw new AdminApiError(404, "not_found", "Registro no encontrado");
  if (res.status === 409) throw new AdminApiError(409, "conflict", "Ya hay una ingesta en curso para esta fuente");
  if (res.status === 429) throw new AdminApiError(429, "rate_limited", "Demasiados intentos. Espera unos minutos.");
  if (res.status === 503) throw new AdminApiError(503, "unavailable", "Administración no disponible");
  if (!res.ok) throw new AdminApiError(res.status, "http", "La API devolvió un error");
  const body = (await res.json()) as Envelope<T>;
  return body;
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

export async function adminRuns(params?: {
  source?: string;
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<AdminRunsPage> {
  const query = new URLSearchParams();
  if (params?.source) query.set("source", params.source);
  if (params?.status) query.set("status", params.status);
  query.set("limit", String(params?.limit ?? 20));
  query.set("offset", String(params?.offset ?? 0));
  const envelope = await requestEnvelope<AdminRun[]>(`/api/v1/admin/runs?${query.toString()}`);
  return {
    runs: envelope.data,
    total: envelope.meta.total ?? 0,
    limit: envelope.meta.limit ?? params?.limit ?? 20,
    offset: envelope.meta.offset ?? params?.offset ?? 0,
  };
}

export function adminRun(id: string): Promise<AdminRun> {
  return request<AdminRun>(`/api/v1/admin/runs/${encodeURIComponent(id)}`);
}

export function adminTriggerIngest(sourceKey: string): Promise<AdminRun> {
  return request<AdminRun>(`/api/v1/admin/ingest/${encodeURIComponent(sourceKey)}`, {
    method: "POST",
  });
}
