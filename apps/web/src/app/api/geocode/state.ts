export type GeocodeBody = {
  data: unknown[];
  meta: { coverage: "partial" | "complete"; failedZones: string[] | null };
};

export type GeocodeCacheEntry = {
  expiresAt: number;
  body: GeocodeBody;
};

export const responseCache = new Map<string, GeocodeCacheEntry>();
export const rateLimitHits = new Map<string, number[]>();

/** Test-only reset for module-local cache and rate-limit state. */
export function resetGeocodeStateForTests() {
  responseCache.clear();
  rateLimitHits.clear();
}
