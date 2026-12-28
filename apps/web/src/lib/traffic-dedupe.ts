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

export type DedupedSpeedControl = SpeedControl & { mergedIds?: string[] };

function speedControlDedupeKey(item: SpeedControl): string | null {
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
}

function speedControlIdentityValues(item: SpeedControl): string[] {
  return [item.id, item.sourceId].filter((value, index, values): value is string =>
    typeof value === "string" && Boolean(value) && values.indexOf(value) === index,
  );
}

/** Collapse indistinguishable DGT radar records while keeping opposing directions and old identifiers as aliases. */
export function dedupePublishedSpeedControls(items: SpeedControl[]): DedupedSpeedControl[] {
  const deduped: DedupedSpeedControl[] = [];
  const canonicalIndexByKey = new Map<string, number>();

  for (const item of items) {
    const key = speedControlDedupeKey(item);
    if (!key) {
      deduped.push({ ...item });
      continue;
    }

    const canonicalIndex = canonicalIndexByKey.get(key);
    if (canonicalIndex === undefined) {
      canonicalIndexByKey.set(key, deduped.length);
      deduped.push({ ...item });
      continue;
    }

    const canonical = deduped[canonicalIndex];
    const mergedIds = canonical.mergedIds ?? speedControlIdentityValues(canonical);
    for (const id of speedControlIdentityValues(item)) {
      if (!mergedIds.includes(id)) mergedIds.push(id);
    }
    if (mergedIds.length > 0) canonical.mergedIds = mergedIds;
  }

  return deduped;
}

/** True when a control is addressed by its canonical id or by an id merged during deduplication. */
export function speedControlMatchesId(control: SpeedControl, id: string): boolean {
  if (!id) return false;
  return control.id === id || (control as DedupedSpeedControl).mergedIds?.includes(id) === true;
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
