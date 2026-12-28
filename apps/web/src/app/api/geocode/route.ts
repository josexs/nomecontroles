import { NextResponse } from "next/server";

const DEFAULT_PHOTON_URL = "https://photon.komoot.io";
const PROVIDER_TIMEOUT_MS = 5000;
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
    return payload.features;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  if (!query || query.length > 200) {
    return NextResponse.json({ error: "Consulta inválida" }, { status: 400 });
  }
  const requestedLimit = Number(url.searchParams.get("limit") ?? "5");
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(Math.trunc(requestedLimit), 10)) : 5;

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

  const places = new Map<string, ReturnType<typeof toPlace>>();
  for (const result of results) {
    for (const feature of result.features ?? []) {
      const place = toPlace(feature as PhotonFeature);
      if (place && !places.has(place.id)) places.set(place.id, place);
    }
  }

  return NextResponse.json({
    data: Array.from(places.values()).filter((place) => place !== null).slice(0, limit),
    meta: { coverage: failedZones.length ? "partial" : "complete", failedZones: failedZones.length ? failedZones : null },
  });
}
