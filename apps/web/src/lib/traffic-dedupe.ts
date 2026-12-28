import type { Incident, SpeedControl } from "@/types/traffic";

type HasSource = { source?: { kind?: string; name?: string; url?: string } | null };

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function sourceKey(item: HasSource): string {
  const source = item.source;
  return [source?.kind ?? "", source?.url ?? "", source?.name ?? ""].map(normalizeText).join("|");
}

function geometryKey(geometry: { type: string; coordinates: unknown } | null | undefined): string | null {
  if (!geometry || (geometry.type !== "Point" && geometry.type !== "LineString")) return null;
  if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) return null;
  return JSON.stringify(geometry);
}

function uniqueByKey<T>(items: T[], getKey: (item: T) => string | null): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = getKey(item);
    if (!key || seen.has(key)) return !key;
    seen.add(key);
    return true;
  });
}

/** Collapse indistinguishable DGT radar records while keeping opposing directions. */
export function dedupePublishedSpeedControls(items: SpeedControl[]): SpeedControl[] {
  return uniqueByKey(items, (item) => {
    const geometry = geometryKey(item.geometry);
    if (!geometry) return null;
    const value = item as SpeedControl & { provinceIne?: string | null };
    return JSON.stringify([
      sourceKey(item),
      normalizeText(item.kind),
      normalizeText(item.road),
      value.provinceIne ?? normalizeText(item.province),
      Number.isFinite(item.kilometerPoint) ? item.kilometerPoint : null,
      Number.isFinite(item.kilometerPointEnd) ? item.kilometerPointEnd : null,
      normalizeText(item.direction),
      geometry,
    ]);
  });
}

/** Collapse duplicate records in the same DGT situation, preserving direction and lane. */
export function dedupeDgtIncidentRecords(items: Incident[]): Incident[] {
  return uniqueByKey(items, (item) => {
    const situationId = item.id.match(/^dgt:sit:([^:]+):rec:/)?.[1];
    const geometry = geometryKey(item.geometry);
    if (!situationId || !geometry) return null;
    return JSON.stringify([
      sourceKey(item),
      situationId,
      normalizeText(item.title),
      normalizeText(item.description),
      normalizeText(item.road),
      normalizeText(item.location),
      normalizeText(item.direction),
      normalizeText(item.laneInfo),
      normalizeText(item.category),
      normalizeText(item.severity),
      normalizeText(item.status),
      item.startAt ?? null,
      item.endAt ?? null,
      geometry,
    ]);
  });
}
