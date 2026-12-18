import { getSpeedControls, type SpeedControlsQuery, type SpeedControlsResult, type StatusResult, type SourceStatus, type DataMode, SSR_TIMEOUT_MS, isTransientTimeout } from "@/lib/api";
import { getSourceStatus } from "@/lib/api";
import { formatKilometerPoint } from "@/lib/utils";
import type { SpeedControl } from "@/types/traffic";

export interface SpeedControlsViewData {
  controls: SpeedControl[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
  isEmpty: boolean;
  /**
   * True when the shown records are real but incomplete: a paged load failed
   * partway. The UI must label counts and lists as partial, never as the
   * complete catalogue. Always false on demo-fallback (nothing to show) and
   * on fully loaded catalogues.
   */
  isPartial: boolean;
}

export interface SpeedControlStatusViewData {
  sources: SourceStatus[];
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
}

export const SPEED_CONTROLS_SOURCE_KEY = "dgt_radars_v1";

/** Normalize a backend speed-control record into the frontend shape. */
export function normalizeLiveSpeedControl(item: SpeedControl): SpeedControl {
  return {
    ...item,
    province: item.province ?? null,
  };
}

/**
 * The radars source status — and only that one. Never falls back to another
 * source: attributing incidents/cameras freshness to this catalogue would
 * present a false availability state.
 */
export function getRadarsSource(sources: SourceStatus[]): SourceStatus | undefined {
  return sources.find((s) => s.sourceKey === SPEED_CONTROLS_SOURCE_KEY);
}

/** Freshness wording sourced exclusively from `dgt_radars_v1` (or its absence). */
export function describeRadarsFreshness(source: SourceStatus | undefined): { label: string; live: boolean; stale: boolean } {
  if (!source) return { label: "Estado de fuente no disponible", live: false, stale: false };
  if (source.freshness === "live") return { label: "Actualizada", live: true, stale: false };
  if (source.freshness === "stale") return { label: "Desactualizada", live: false, stale: true };
  return { label: "Estado de fuente no disponible", live: false, stale: false };
}

export interface SpeedControlsLinkParams {
  q: string;
  road: string;
  province: string;
  kind: string;
  selectedId: string;
}

/**
 * Catalogue links use the same parameter names the `/controles` page reads
 * (`q`, `carretera`, `provincia`, `tipo`, `control`), so selecting a record
 * preserves every active filter. Empty values are dropped.
 */
export function buildSpeedControlsHref(
  current: SpeedControlsLinkParams,
  overrides: Record<string, string | undefined> = {},
): string {
  const params = new URLSearchParams();
  const next: Record<string, string> = {
    q: current.q,
    carretera: current.road,
    provincia: current.province,
    tipo: current.kind,
    control: current.selectedId,
    ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined) as Array<[string, string]>),
  };
  for (const [k, v] of Object.entries(next)) {
    if (v) params.set(k, v);
  }
  const qs = params.toString();
  return qs ? `/controles?${qs}` : "/controles";
}

export async function loadSpeedControls(query: SpeedControlsQuery = {}): Promise<SpeedControlsViewData> {
  const result: SpeedControlsResult = await getSpeedControls(query);

  if (result.mode === "demo-fallback") {
    // No demo fixtures for speed controls: fixture locations would be
    // invented positions presented as official data. Return empty + error.
    return {
      controls: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      apiError: result.error,
      isDemoFallback: true,
      isEmpty: true,
      isPartial: false,
    };
  }

  return {
    controls: result.items.map(normalizeLiveSpeedControl),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
    mode: "live",
    isDemoFallback: false,
    isEmpty: result.items.length === 0,
    isPartial: false,
  };
}

export async function loadSpeedControlStatus(): Promise<SpeedControlStatusViewData> {
  const result: StatusResult = await getSourceStatus();
  return {
    sources: result.sources,
    mode: result.mode,
    apiError: result.error,
    isDemoFallback: result.mode === "demo-fallback",
  };
}

/**
 * Loads the whole published speed-control catalog with a defensive upper
 * bound. The catalog is small (~740 locations); callers showing counts must
 * use `total` and warn when `isTruncated` is true.
 *
 * Availability semantics (never show an error as live data):
 * - First request fails → `demo-fallback` + `isDemoFallback: true`, empty,
 *   original error preserved. There is no fixture fallback: the catalogue
 *   is simply unavailable.
 * - A later page fails → `live` records loaded so far, `isPartial: true`,
 *   `isTruncated: true`, original error preserved. The catalogue is
 *   incomplete and the UI must say so.
 * - An aborted signal rejects immediately without fallback: cancellation is
 *   user intent, not outage.
 */
export async function loadAllSpeedControls(maxItems = 2000, signal?: AbortSignal): Promise<SpeedControlsViewData & { isTruncated: boolean }> {
  const pageSize = 100;
  const concurrency = 4;
  const timeoutMs = SSR_TIMEOUT_MS;
  signal?.throwIfAborted();
  let first = await getSpeedControls({ limit: pageSize, offset: 0, signal, timeoutMs });

  // Single retry for transient cold-start timeout on the first page only.
  if (isTransientTimeout(first)) {
    signal?.throwIfAborted();
    first = await getSpeedControls({ limit: pageSize, offset: 0, signal, timeoutMs });
  }

  if (first.mode === "demo-fallback") {
    return {
      controls: [],
      total: 0,
      limit: 0,
      offset: 0,
      mode: "demo-fallback",
      apiError: first.error ?? "No se pudo conectar con la API.",
      isDemoFallback: true,
      isEmpty: true,
      isPartial: false,
      isTruncated: false,
    };
  }

  const items = [...first.items];
  const total = first.total;
  const offsets: number[] = [];
  for (let offset = first.items.length; offset < Math.min(total, maxItems); offset += pageSize) {
    offsets.push(offset);
  }

  let done = false;
  for (let i = 0; i < offsets.length && !done; i += concurrency) {
    signal?.throwIfAborted();
    const batch = offsets.slice(i, i + concurrency);
    const pages = await Promise.all(
      batch.map((offset) => getSpeedControls({ limit: Math.min(pageSize, maxItems - offset), offset, signal, timeoutMs })),
    );
    for (const next of pages) {
      if (next.mode !== "live") {
        return {
          controls: items.map(normalizeLiveSpeedControl),
          total,
          limit: items.length,
          offset: 0,
          mode: "live",
          apiError: next.error ?? "La carga paginada se interrumpió.",
          isDemoFallback: false,
          isEmpty: items.length === 0,
          isPartial: true,
          isTruncated: true,
        };
      }
      if (next.items.length === 0) {
        done = true;
        break;
      }
      items.push(...next.items);
    }
  }

  return {
    controls: items.map(normalizeLiveSpeedControl),
    total,
    limit: items.length,
    offset: 0,
    mode: "live",
    isDemoFallback: false,
    isEmpty: items.length === 0,
    isPartial: false,
    isTruncated: items.length < total,
  };
}

/** Human label for a device kind (matches the DGT device-set semantics). */
export function formatSpeedControlKind(kind: SpeedControl["kind"] | string | null | undefined): string {
  if (kind === "fixed") return "Radar fijo";
  if (kind === "section") return "Tramo de velocidad media";
  return "Elemento publicado";
}

/** Display name for a kilometre point; null when the source provides none. */
export function formatSpeedControlKm(km: unknown): string | null {
  return formatKilometerPoint(km);
}
