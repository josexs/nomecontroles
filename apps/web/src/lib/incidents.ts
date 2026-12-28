import { getIncidents, getSourceStatus, type IncidentsQuery, type IncidentsResult, type StatusResult, type SourceStatus, type DataMode, SSR_TIMEOUT_MS, SSR_WARMUP_TIMEOUT_MS, isTransientTimeout, withTransientTimeoutRetry } from "@/lib/api";
import type { Incident } from "@/types/traffic";
import { dedupeDgtIncidentRecords } from "@/lib/traffic-dedupe";

export interface IncidentsViewData {
  incidents: Incident[];
  total: number;
  limit: number;
  offset: number;
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
  isEmpty: boolean;
  timedOut?: boolean;
  transient?: boolean;
}

export interface StatusViewData {
  sources: SourceStatus[];
  mode: DataMode;
  apiError?: string;
  isDemoFallback: boolean;
  timedOut?: boolean;
  transient?: boolean;
}

export interface SsrLoadOptions {
  /** Per-request timeout. Defaults to SSR_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Retry once on transient internal timeout (cold start). Defaults to true for SSR loaders. */
  retryTransientTimeouts?: boolean;
}

export async function loadIncidents(query: IncidentsQuery = {}, options: SsrLoadOptions = {}): Promise<IncidentsViewData> {
  const timeoutMs = options.timeoutMs ?? query.timeoutMs ?? SSR_TIMEOUT_MS;
  const retryTransientTimeouts = options.retryTransientTimeouts ?? true;
  const run = () => getIncidents({ ...query, timeoutMs });
  const result: IncidentsResult = retryTransientTimeouts ? await withTransientTimeoutRetry(run, 1) : await run();

  if (result.mode === "demo-fallback") {
    return {
      incidents: [],
      total: 0,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      mode: "demo-fallback",
      apiError: result.error,
      isDemoFallback: true,
      isEmpty: true,
      timedOut: result.timedOut,
      transient: result.transient,
    };
  }

  return {
    incidents: result.items,
    total: result.total,
    limit: result.limit,
    offset: result.offset,
    mode: "live",
    isDemoFallback: false,
    isEmpty: result.items.length === 0,
  };
}

/** Sequential warmup probe: wakes Render origin before parallel fan-out. No retry (budget). */
export async function loadSourceStatusWarmup(): Promise<StatusViewData> {
  return loadSourceStatus({ timeoutMs: SSR_WARMUP_TIMEOUT_MS, retryTransientTimeouts: false });
}

export async function loadSourceStatus(options: { timeoutMs?: number; retryTransientTimeouts?: boolean } = {}): Promise<StatusViewData> {
  const timeoutMs = options.timeoutMs ?? SSR_TIMEOUT_MS;
  const retryTransientTimeouts = options.retryTransientTimeouts ?? true;
  const run = () => getSourceStatus(undefined, timeoutMs);
  const result: StatusResult = retryTransientTimeouts ? await withTransientTimeoutRetry(run, 1) : await run();
  return {
    sources: result.sources,
    mode: result.mode,
    apiError: result.error,
    isDemoFallback: result.mode === "demo-fallback",
    timedOut: result.timedOut,
    transient: result.transient,
  };
}

export function pickPrimarySource(sources: SourceStatus[]): SourceStatus | undefined {
  return sources.find((s) => s.sourceKey === "dgt_incidents_v37") ?? sources[0];
}


export interface SsrLoadAllOptions {
  retryTransientTimeouts?: boolean;
  /** Global pagination budget (ms). When exceeded, stop fetching more pages and return partial. */
  budgetMs?: number;
  /** Time source for deterministic tests. */
  now?: () => number;
}

/**
 * Loads every incident page for the map, with a defensive upper bound.
 * If the source contains more than the cap, the caller receives isTruncated=true
 * and must communicate that the map is showing a partial set.
 *
 * Pages are fetched in parallel batches: the backend caps `limit` at 100,
 * so throughput comes from concurrency, not page size. Order is preserved
 * (Promise.all resolves in input order per batch). An aborted signal rejects
 * immediately without demo-fallback: cancellation is user intent, not outage.
 */
export async function loadAllIncidentsForMap(maxItems = 1500, signal?: AbortSignal, options: SsrLoadAllOptions = {}): Promise<IncidentsViewData & { isTruncated: boolean }> {
  const pageSize = 100;
  const concurrency = 4;
  const timeoutMs = SSR_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const deadline = typeof options.budgetMs === "number" ? now() + options.budgetMs : undefined;
  const hasBudget = (minRemainingMs = 0) => deadline === undefined || (deadline - now()) > minRemainingMs;
  const budgetExhausted = () => deadline !== undefined && (deadline - now()) <= 0;

  signal?.throwIfAborted();
  // Operational map shows current incidents only (backend-filtered).
  const base = { lifecycle: "current" as const };
  if (!hasBudget(timeoutMs)) {
    return { incidents: [], total: 0, limit: 0, offset: 0, mode: "demo-fallback", apiError: "Presupuesto de carga agotado antes de iniciar.", isDemoFallback: true, isEmpty: true, isTruncated: false };
  }
  let first = await getIncidents({ ...base, limit: pageSize, offset: 0, signal, timeoutMs });

  // Single retry for transient cold-start timeout on the first page only.
  const retryTransientTimeouts = options.retryTransientTimeouts ?? true;
  if (retryTransientTimeouts && isTransientTimeout(first)) {
    signal?.throwIfAborted();
    if (hasBudget(timeoutMs)) {
      first = await getIncidents({ ...base, limit: pageSize, offset: 0, signal, timeoutMs });
    }
  }

  if (first.mode === "demo-fallback") {
    return {
      incidents: [],
      total: 0,
      limit: pageSize,
      offset: 0,
      mode: "demo-fallback",
      apiError: first.error,
      isDemoFallback: true,
      isEmpty: true,
      isTruncated: false,
      timedOut: first.timedOut,
      transient: first.transient,
    };
  }

  const items = [...first.items];
  const total = first.total;
  const offsets: number[] = [];
  for (let offset = first.items.length; offset < Math.min(total, maxItems); offset += pageSize) {
    offsets.push(offset);
  }

  let done = false;
  let budgetStopped = false;
  for (let i = 0; i < offsets.length && !done; i += concurrency) {
    signal?.throwIfAborted();
    if (!hasBudget(timeoutMs)) { budgetStopped = true; break; }
    const batch = offsets.slice(i, i + concurrency);
    const pages = await Promise.all(
      batch.map((offset) => getIncidents({ ...base, limit: Math.min(pageSize, maxItems - offset), offset, signal, timeoutMs })),
    );
    for (const next of pages) {
      if (next.mode !== "live") {
        const incidents = dedupeDgtIncidentRecords(items);
        return {
          incidents,
          total,
          limit: incidents.length,
          offset: 0,
          mode: "live",
          apiError: next.error ?? "La carga paginada se interrumpió.",
          isDemoFallback: false,
          isEmpty: items.length === 0,
          isTruncated: true,
          timedOut: next.timedOut,
          transient: next.transient,
        };
      }
      if (next.items.length === 0) {
        done = true;
        break;
      }
      items.push(...next.items);
    }
    if (!done && budgetExhausted()) { budgetStopped = true; break; }
  }

  const rawItemCount = items.length;
  const truncated = rawItemCount < total || budgetStopped;
  const incidents = dedupeDgtIncidentRecords(items);
  return {
    incidents,
    total: truncated ? total : incidents.length,
    limit: incidents.length,
    offset: 0,
    mode: "live",
    isDemoFallback: false,
    isEmpty: items.length === 0,
    isTruncated: truncated,
    ...(budgetStopped ? { apiError: "Presupuesto de carga agotado: se muestran resultados parciales." } : {}),
  };
}
