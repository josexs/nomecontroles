export const CAMERA_FAVORITES_STORAGE_KEY = "nomecontroles:favorites:cameras:v1";

type CameraFavoriteLike = {
  sourceId?: string | null;
  id?: string | null;
};

type StoredCameraFavorites = {
  v: 1;
  ids: string[];
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function cleanId(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function uniqueIds(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const id = cleanId(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function prefixedVariants(id: string): string[] {
  const prefix = "dgtcam:";
  if (id.startsWith(prefix)) {
    const bare = id.slice(prefix.length);
    return bare ? [id, bare] : [id];
  }
  return [id, `${prefix}${id}`];
}

export function getCameraFavoriteId(camera: CameraFavoriteLike | null | undefined): string | null {
  const sourceId = cleanId(camera?.sourceId);
  if (sourceId) return sourceId;
  const id = cleanId(camera?.id);
  if (id) return id;
  return null;
}

/** Canonical and legacy identifiers that can address the same DGT camera. */
export function getCameraFavoriteAliases(camera: CameraFavoriteLike | null | undefined): string[] {
  const direct = uniqueIds([cleanId(camera?.sourceId), cleanId(camera?.id)]);
  return uniqueIds(direct.flatMap(prefixedVariants));
}

export function parseCameraFavoriteIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isStringArray(parsed)) {
      // Back-compat simple format: ["163994", ...]
      return normalizeCameraFavoriteIds(parsed);
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as Partial<StoredCameraFavorites>).v === 1 &&
      isStringArray((parsed as Partial<StoredCameraFavorites>).ids)
    ) {
      return normalizeCameraFavoriteIds((parsed as StoredCameraFavorites).ids);
    }
    return [];
  } catch {
    return [];
  }
}

export function normalizeCameraFavoriteIds(ids: readonly string[]): string[] {
  return uniqueIds(ids);
}

export function serializeCameraFavoriteIds(ids: readonly string[]): string {
  const payload: StoredCameraFavorites = { v: 1, ids: normalizeCameraFavoriteIds(ids) };
  return JSON.stringify(payload);
}

export function readCameraFavoriteIds(
  storage: Pick<Storage, "getItem"> | null | undefined = typeof window !== "undefined" ? window.localStorage : null,
): string[] {
  if (!storage) return [];
  try {
    return parseCameraFavoriteIds(storage.getItem(CAMERA_FAVORITES_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeCameraFavoriteIds(
  ids: readonly string[],
  storage: Pick<Storage, "setItem"> | null | undefined = typeof window !== "undefined" ? window.localStorage : null,
): string[] {
  const normalized = normalizeCameraFavoriteIds(ids);
  if (!storage) return normalized;
  try {
    storage.setItem(CAMERA_FAVORITES_STORAGE_KEY, serializeCameraFavoriteIds(normalized));
  } catch {
    // Ignore storage write errors (private mode/quota); keep in-memory state working.
  }
  return normalized;
}

export function toggleCameraFavoriteId(ids: readonly string[], id: string | null | undefined): string[] {
  const normalizedId = cleanId(id);
  if (!normalizedId) return normalizeCameraFavoriteIds(ids);
  const normalized = normalizeCameraFavoriteIds(ids);
  if (normalized.includes(normalizedId)) return normalized.filter((value) => value !== normalizedId);
  return [...normalized, normalizedId];
}

/** Toggle a camera while removing any legacy prefixed/bare alias of the same camera. */
export function toggleCameraFavorite(ids: readonly string[], camera: CameraFavoriteLike | null | undefined): string[] {
  const canonicalId = getCameraFavoriteId(camera);
  if (!canonicalId) return normalizeCameraFavoriteIds(ids);
  const normalized = normalizeCameraFavoriteIds(ids);
  const aliases = getCameraFavoriteAliases(camera);
  if (aliases.some((alias) => normalized.includes(alias))) {
    return normalized.filter((value) => !aliases.includes(value));
  }
  return [...normalized, canonicalId];
}

export function isCameraFavorite(ids: readonly string[], id: string | null | undefined): boolean {
  const normalizedId = cleanId(id);
  if (!normalizedId) return false;
  return ids.includes(normalizedId);
}

/** True when storage contains the canonical id or a legacy prefixed/bare alias. */
export function cameraMatchesFavorite(ids: readonly string[], camera: CameraFavoriteLike | null | undefined): boolean {
  return getCameraFavoriteAliases(camera).some((alias) => isCameraFavorite(ids, alias));
}
