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

export function getCameraFavoriteId(camera: CameraFavoriteLike | null | undefined): string | null {
  const sourceId = typeof camera?.sourceId === "string" ? camera.sourceId.trim() : "";
  if (sourceId) return sourceId;
  const id = typeof camera?.id === "string" ? camera.id.trim() : "";
  if (id) return id;
  return null;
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
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of ids) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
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
  const normalizedId = typeof id === "string" ? id.trim() : "";
  if (!normalizedId) return normalizeCameraFavoriteIds(ids);
  const normalized = normalizeCameraFavoriteIds(ids);
  if (normalized.includes(normalizedId)) return normalized.filter((value) => value !== normalizedId);
  return [...normalized, normalizedId];
}

export function isCameraFavorite(ids: readonly string[], id: string | null | undefined): boolean {
  const normalizedId = typeof id === "string" ? id.trim() : "";
  if (!normalizedId) return false;
  return ids.includes(normalizedId);
}
