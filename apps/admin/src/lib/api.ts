import type { AdminOverview } from "@/lib/status";

export const SESSION_COOKIE = "nome_admin_session";

export function apiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000";
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: "unauthorized" | "forbidden" | "rate_limited" | "unavailable" | "http";

  constructor(status: number, code: AdminApiError["code"], message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit, cookie?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBaseUrl()}${path}`, {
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
  if (res.status === 429) throw new AdminApiError(429, "rate_limited", "Demasiados intentos. Espera unos minutos.");
  if (res.status === 503) throw new AdminApiError(503, "unavailable", "Administración no disponible");
  if (!res.ok) throw new AdminApiError(res.status, "http", "La API devolvió un error");
  const body = (await res.json()) as { data: T };
  return body.data;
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
