import { isAbortError } from "./api";
import { userFacingServiceError } from "./utils";
import { searchFallbackPlaces } from "./route-fallback-places";

export interface RoutePlace {
  id: string;
  name: string;
  detail: string;
  lat: number;
  lon: number;
  kind: string;
  source: { name: string; kind: string; url?: string };
}

export interface RoutePath {
  distanceM: number;
  durationS: number;
  geometry: { type: "LineString"; coordinates: Array<[number, number]> };
  waypoints: Array<[number, number]>;
  source: { name: string; kind: string; url?: string };
}

export type DataMode = "live" | "demo-fallback";

const DEFAULT_API_BASE = "http://localhost:8000";

function getApiBaseUrl(): string {
  if (typeof window !== "undefined") return "/api/backend";
  const raw = process.env.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || DEFAULT_API_BASE;
  return raw.replace(/\/+$/, "");
}

async function fetchJson<T>(path: string, timeoutMs: number, signal?: AbortSignal, sameOrigin = false): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    signal.throwIfAborted();
    signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  try {
    const res = await fetch(`${sameOrigin ? "" : getApiBaseUrl()}${path}`, {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`API error ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}

interface Envelope<T> {
  data: T;
  meta?: { coverage?: string; failedZones?: string[] };
}

export type PlacesResult = {
  items: RoutePlace[];
  error?: string;
  fallback?: boolean;
  partial?: boolean;
};

/** Geocode a place name (Spain-biased). Aborts reject; failures fall back to local list. */
export async function getPlaces(
  query: string,
  signal?: AbortSignal,
): Promise<PlacesResult> {
  const q = query.trim();
  if (!q) return { items: [] };
  try {
    const json = await fetchJson<Envelope<RoutePlace[]>>(
      `/api/geocode?${new URLSearchParams({ q, limit: "5" }).toString()}`,
      10000,
      signal,
      true,
    );
    const items = Array.isArray(json.data) ? json.data : [];
    const coverage = json.meta?.coverage;
    if (coverage === "partial") {
      const zones = Array.isArray(json.meta?.failedZones) ? json.meta!.failedZones : [];
      const zoneLabel = zones.includes("canarias") ? "Canarias" : zones.includes("peninsula_baleares") ? "Península/Baleares" : "alguna zona";
      return {
        items,
        partial: true,
        error: `Resultados parciales: no se pudo consultar ${zoneLabel}. Puedes reintentar.`,
      };
    }
    return { items };
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) throw err;
    const fallback = searchFallbackPlaces(q, 5);
    if (fallback.length > 0) {
      return {
        items: fallback,
        fallback: true,
        error: "El buscador de localidades no está disponible ahora mismo. Se muestran ciudades frecuentes.",
      };
    }
    return {
      items: [],
      error: "No se pudieron cargar sugerencias ahora mismo. Reintenta o escribe otra localidad.",
    };
  }
}

/** Calculate a driving route between two coordinates. Aborts reject; failures carry error. */
export async function getRoute(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  signal?: AbortSignal,
): Promise<{ route: RoutePath | null; error?: string }> {
  try {
    const params = new URLSearchParams({
      from_lon: String(from.lon),
      from_lat: String(from.lat),
      to_lon: String(to.lon),
      to_lat: String(to.lat),
    });
    const json = await fetchJson<Envelope<RoutePath>>(`/api/v1/routes?${params.toString()}`, 20000, signal);
    return json.data ? { route: json.data } : { route: null, error: "El proveedor no devolvió trazado" };
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) throw err;
    return { route: null, error: userFacingServiceError(err instanceof Error ? err.message : undefined, "El servicio de rutas no está disponible temporalmente") };
  }
}

export function formatRoutePlaceKind(kind: string | null | undefined): string {
  const map: Record<string, string> = {
    locality: "Localidad",
    road: "Carretera",
    place: "Lugar",
    area: "Zona",
  };
  return map[kind ?? ""] ?? "Lugar";
}

/** Human duration: 241 min → "4 h 01 min". Never invents precision beyond minutes. */
export function formatRouteDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "—";
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")} min`;
}

/** Human distance: 356700 m → "356,7 km". */
export function formatRouteDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} km`;
}
