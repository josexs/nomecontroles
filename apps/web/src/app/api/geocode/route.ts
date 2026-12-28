import { NextResponse } from "next/server";
import { rateLimitHits, responseCache, type GeocodeBody } from "./state";

const DEFAULT_PHOTON_URL = "https://photon.komoot.io";
const PROVIDER_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_REQUESTS = 60;
const SPAIN_BOXES = [
  { name: "peninsula_baleares", bbox: "-9.5,35.5,4.5,44.0" },
  { name: "canarias", bbox: "-18.5,27.5,-13.0,29.6" },
] as const;

type PhotonFeature = {
  properties?: Record<string, unknown>;
  geometry?: { coordinates?: unknown };
};

function toPlace(feature: PhotonFeature) {
  const props = feature.properties;
  const coords = feature.geometry?.coordinates;
  if (!props || !Array.isArray(coords) || coords.length < 2) return null;

  const lon = Number(coords[0]);
  const lat = Number(coords[1]);
  const name = String(props.name ?? "").trim();
  if (!name || !Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;

  const osmType = props.osm_type;
  const osmId = props.osm_id;
  const id = osmType && osmId != null ? `osm:${osmType}:${osmId}` : `photon:${name}:${lat},${lon}`;
  const detail = [props.city, props.county, props.state, props.country]
    .filter((part): part is string => typeof part === "string" && Boolean(part.trim()))
    .join(", ");
  const osmKey = String(props.osm_key ?? "");
  const osmValue = String(props.osm_value ?? "");
  const kind = ["place", "boundary"].includes(osmKey) && ["city", "town", "village", "administrative"].includes(osmValue)
    ? "locality"
    : osmKey === "highway"
      ? "road"
      : ["place", "boundary"].includes(osmKey)
        ? "area"
        : "place";

  return {
    id,
    name,
    detail,
    lat,
    lon,
    kind,
    source: { name: "Photon (Komoot) geocoder", kind: "demo", url: "https://photon.komoot.io/" },
  };
}

function normalizeCountryText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
}

function placePresentationKey(place: NonNullable<ReturnType<typeof toPlace>>): string {
  return [place.kind, place.name, place.detail].map((part) => normalizeCountryText(part)).join("|");
}

function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const earthRadiusM = 6_371_000;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLon = (b.lon - a.lon) * Math.PI / 180;
  const lat1 = a.lat * Math.PI / 180;
  const lat2 = b.lat * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusM * Math.asin(Math.sqrt(h));
}

const SAME_PRESENTATION_RADIUS_M = 1500;

function formatApproximateCoordinate(value: number): string {
  return value.toLocaleString("es-ES", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}


function isSpainFeature(feature: unknown): boolean {
  const props = (feature as PhotonFeature).properties;
  if (!props) return false;
  const countryCode = String(props.countrycode ?? props.country_code ?? "").trim().toUpperCase();
  if (countryCode) return countryCode === "ES";
  return ["espana", "spain"].includes(normalizeCountryText(props.country));
}

async function fetchBox(query: string, limit: number, bbox: string): Promise<unknown[]> {
  const baseUrl = (process.env.ROUTING_PHOTON_URL || DEFAULT_PHOTON_URL).replace(/\/+$/, "");
  const url = new URL(`${baseUrl}/api/`);
  url.search = new URLSearchParams({ q: query, limit: String(limit), bbox }).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "User-Agent": "nomecontroles-web/0.1 (+https://github.com/josexs/nomecontroles)",
      },
    });
    if (!response.ok) throw new Error("Geocoder request failed");
    const payload = await response.json() as { features?: unknown };
    if (!Array.isArray(payload.features)) throw new Error("Invalid geocoder response");
    return payload.features.filter(isSpainFeature);
  } finally {
    clearTimeout(timer);
  }
}

function cacheKey(query: string, limit: number): string {
  return `${query.normalize("NFC").toLocaleLowerCase("es")}|${limit}`;
}

function clientRateKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

function consumeRateLimit(key: string, now: number): number {
  const hits = (rateLimitHits.get(key) ?? []).filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_REQUESTS) {
    rateLimitHits.set(key, hits);
    return Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - hits[0])) / 1000));
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return 0;
}

function pruneExpiredState(now: number) {
  for (const [key, entry] of responseCache) {
    if (entry.expiresAt <= now) responseCache.delete(key);
  }
  for (const [key, hits] of rateLimitHits) {
    const active = hits.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
    if (active.length) rateLimitHits.set(key, active);
    else rateLimitHits.delete(key);
  }
}

function jsonResponse(body: GeocodeBody, cacheState: "hit" | "miss"): NextResponse {
  return NextResponse.json(body, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=600, stale-while-revalidate=300",
      "x-geocode-cache": cacheState,
    },
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  const now = Date.now();
  pruneExpiredState(now);
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  if (!query || query.length > 200) {
    return NextResponse.json({ error: "Consulta inválida" }, { status: 400 });
  }
  const requestedLimit = Number(url.searchParams.get("limit") ?? "5");
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(Math.trunc(requestedLimit), 10)) : 5;

  const key = cacheKey(query, limit);
  const cached = responseCache.get(key);
  if (cached && cached.expiresAt > now) return jsonResponse(cached.body, "hit");

  const retryAfter = consumeRateLimit(clientRateKey(request), now);
  if (retryAfter > 0) {
    return NextResponse.json({ error: "Demasiadas consultas. Inténtalo de nuevo en unos segundos." }, {
      status: 429,
      headers: { "Retry-After": String(retryAfter) },
    });
  }

  const results = await Promise.all(SPAIN_BOXES.map(async (zone) => {
    try {
      return { zone: zone.name, features: await fetchBox(query, limit, zone.bbox) };
    } catch {
      return { zone: zone.name, features: null };
    }
  }));
  const failedZones = results.filter((result) => result.features === null).map((result) => result.zone);
  if (failedZones.length === SPAIN_BOXES.length) {
    return NextResponse.json({ error: "Geocoder unavailable" }, { status: 502 });
  }

  const placesByZone = results.map((result) => {
    const places = new Map<string, NonNullable<ReturnType<typeof toPlace>>>();
    for (const feature of result.features ?? []) {
      const place = toPlace(feature as PhotonFeature);
      if (place && !places.has(place.id)) places.set(place.id, place);
    }
    return Array.from(places.values());
  });
  const places = new Map<string, NonNullable<ReturnType<typeof toPlace>>>();
  const presentedPlaces = new Map<string, Array<NonNullable<ReturnType<typeof toPlace>>>>();
  for (let index = 0; places.size < limit && index < limit; index += 1) {
    for (const zonePlaces of placesByZone) {
      const place = zonePlaces[index];
      if (!place || places.has(place.id)) continue;
      const presentationKey = placePresentationKey(place);
      const representatives = presentedPlaces.get(presentationKey) ?? [];
      if (representatives.some((other) => distanceMeters(place, other) <= SAME_PRESENTATION_RADIUS_M)) continue;
      representatives.push(place);
      presentedPlaces.set(presentationKey, representatives);
      places.set(place.id, place);
    }
  }

  for (const representatives of presentedPlaces.values()) {
    if (representatives.length < 2) continue;
    for (const place of representatives) {
      const reference = `Zona aprox. lat ${formatApproximateCoordinate(place.lat)}, lon ${formatApproximateCoordinate(place.lon)}`;
      place.detail = place.detail ? `${reference} · ${place.detail}` : reference;
    }
  }

  const body: GeocodeBody = {
    data: Array.from(places.values()).slice(0, limit),
    meta: { coverage: failedZones.length ? "partial" : "complete", failedZones: failedZones.length ? failedZones : null },
  };
  if (body.meta.coverage === "complete") {
    responseCache.set(key, { expiresAt: now + CACHE_TTL_MS, body });
  }
  return jsonResponse(body, "miss");
}
