"use client";

import { useCallback, useRef, useState } from "react";

import { isValidCoord } from "./geo";

export type GeoPermissionState = "idle" | "requesting" | "available" | "denied" | "unavailable";

export interface GeoFix {
  lat: number;
  lng: number;
  /** Horizontal accuracy in meters, when the browser provides it. */
  accuracy: number | null;
}

export type GeoRequestErrorKind = "unsupported" | "denied" | "unavailable" | "timeout" | "invalid-fix";

export interface GeoRequestError {
  kind: GeoRequestErrorKind;
  message: string;
}

function fail(kind: GeoRequestErrorKind, message: string): GeoRequestError {
  return { kind, message };
}

/**
 * Minimal position source (the browser's Geolocation API shape).
 * Injectable for deterministic tests; defaults to the real API.
 */
export interface GeoProvider {
  getCurrentPosition(
    onSuccess: (pos: { coords: { latitude: number; longitude: number; accuracy?: number | null } }) => void,
    onError: (err: { code?: number; message?: string }) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
}

/**
 * One-shot browser position read. No tracking, no persistence: the fix stays
 * in component memory for the session and is never sent to our API, stored
 * anywhere, logged or placed in URLs. Note: centering the map makes the
 * browser fetch map tiles for the visible area — see TILE_PROVIDER_NOTE.
 */
export function requestGeolocation(timeoutMs = 10000, provider?: GeoProvider | null): Promise<GeoFix> {
  const geo =
    provider !== undefined
      ? provider
      : typeof navigator !== "undefined" && "geolocation" in navigator
        ? (navigator.geolocation as GeoProvider)
        : null;
  if (!geo) {
    return Promise.reject(fail("unsupported", "Este navegador no ofrece geolocalización."));
  }
  return new Promise<GeoFix>((resolve, reject) => {
    geo.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy =
          typeof pos.coords.accuracy === "number" && Number.isFinite(pos.coords.accuracy)
            ? pos.coords.accuracy
            : null;
        if (!isValidCoord(lat, lng)) {
          reject(fail("invalid-fix", "La posición recibida no es válida."));
          return;
        }
        resolve({ lat, lng, accuracy });
      },
      (err) => {
        const code = typeof err?.code === "number" ? err.code : 0;
        if (code === 1) {
          reject(fail("denied", "Permiso de ubicación denegado. Puedes activarlo en el navegador o usar «Mi zona»."));
        } else if (code === 3) {
          reject(fail("timeout", "No se pudo obtener la ubicación a tiempo. Inténtalo de nuevo."));
        } else {
          reject(fail("unavailable", "Ubicación no disponible en este momento."));
        }
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60000 },
    );
  });
}

export function statusFromRequestError(err: unknown): Exclude<GeoPermissionState, "idle" | "requesting" | "available"> {
  const kind = (err as Partial<GeoRequestError> | null)?.kind;
  return kind === "denied" ? "denied" : "unavailable";
}

/**
 * Short user-facing disclosure shown next to the locate control. Precise
 * wording matters: GPS coordinates never leave the browser toward our
 * services, but rendering the map inherently fetches cartography for the
 * visible area.
 */
export const GPS_PRIVACY_NOTE =
  "Tus coordenadas GPS no se envían a nuestra API ni se guardan en ningún sitio.";

function styleHostname(styleUrl: string | null | undefined): string | null {
  if (!styleUrl) return null;
  try {
    const host = new URL(styleUrl).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Tile-provider disclosure naming the real provider when identifiable.
 * The effective style URL comes from the map view (default OpenFreeMap
 * unless NEXT_PUBLIC_MAP_STYLE_URL overrides it): an OpenFreeMap host is
 * named directly, any other host is named factually as the configured
 * provider, and a missing/unparseable URL falls back to a generic wording.
 * Never claims exact GPS coordinates are shared — only tile requests for
 * the visible area, from which the approximate zone can be inferred.
 */
export function tileProviderNote(styleUrl?: string | null): string {
  const host = styleHostname(styleUrl);
  const provider =
    host === null
      ? "el proveedor cartográfico"
      : host === "openfreemap.org" || host.endsWith(".openfreemap.org")
        ? "OpenFreeMap"
        : `el proveedor cartográfico configurado (${host})`;
  return (
    `Al mover o centrar el mapa, ${provider} recibe peticiones de teselas de la zona ` +
    `visible, por lo que puede inferirla de forma aproximada. Nunca recibe tus coordenadas exactas.`
  );
}

/**
 * Thin React wrapper: owns status/position state, delegates the read to
 * requestGeolocation (unit-tested separately). Position lives only in
 * component memory — nothing is persisted or sent to our backend.
 * (Map tiles for the visible area are still fetched from the cartography
 * provider when the view moves; see TILE_PROVIDER_NOTE.)
 */
export function useGeolocation() {
  const [status, setStatus] = useState<GeoPermissionState>("idle");
  const [position, setPosition] = useState<GeoFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const request = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setStatus("requesting");
    setError(null);
    try {
      const fix = await requestGeolocation();
      setPosition(fix);
      setStatus("available");
    } catch (err) {
      setStatus(statusFromRequestError(err));
      setError(err instanceof Error ? err.message : (err as GeoRequestError)?.message ?? "Ubicación no disponible.");
    } finally {
      busyRef.current = false;
    }
  }, []);

  const clear = useCallback(() => {
    setStatus("idle");
    setPosition(null);
    setError(null);
  }, []);

  return { status, position, error, request, clear };
}
