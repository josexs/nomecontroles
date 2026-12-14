"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import {
  AdminApiError,
  adminMe,
  adminOverview,
  adminRuns,
  adminTriggerIngest,
  type AdminRun,
} from "@/lib/api";
import { formatDateTime, timeAgo } from "@/lib/format";
import { canTriggerManually, runCounters, runState, runStatusDetail, runStatusLabel } from "@/lib/runs";
import type { AdminOverview } from "@/lib/status";
import { AdminHeader } from "@/components/admin-header";
import { StatusPill } from "@/components/status-pill";

const PAGE_SIZE = 10;

type Notice = { kind: "ok" | "error"; text: string } | null;

function durationLabel(run: Pick<AdminRun, "durationMs" | "finishedAt" | "status">): string {
  if (run.durationMs != null) return `${(run.durationMs / 1000).toFixed(1)} s`;
  return run.status === "running" ? "en curso" : "—";
}

export default function IngestasPage() {
  const router = useRouter();
  // Stable navigation handle: `load` must keep a stable identity so the
  // initial effect runs once (a fresh router object per render would
  // otherwise re-trigger it into a reload loop).
  const pushRef = useRef(router.push);
  pushRef.current = router.push;
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [runs, setRuns] = useState<AdminRun[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [sourceFilter, setSourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [triggering, setTriggering] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(
    async (nextOffset: number, nextSource: string, nextStatus: string) => {
      setLoading(true);
      setError(null);
      try {
        await adminMe();
        const [ov, page] = await Promise.all([
          adminOverview(),
          adminRuns({
            source: nextSource || undefined,
            status: nextStatus || undefined,
            limit: PAGE_SIZE,
            offset: nextOffset,
          }),
        ]);
        setOverview(ov);
        setRuns(page.runs);
        setTotal(page.total);
      } catch (err) {
        if (err instanceof AdminApiError && err.code === "unauthorized") {
          pushRef.current("/login");
          return;
        }
        setError(err instanceof AdminApiError ? err.message : "Error inesperado al contactar con la API.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    load(0, "", "");
  }, [load]);

  function applyFilters(nextSource: string, nextStatus: string) {
    setSourceFilter(nextSource);
    setStatusFilter(nextStatus);
    setOffset(0);
    load(0, nextSource, nextStatus);
  }

  function goTo(nextOffset: number) {
    setOffset(nextOffset);
    load(nextOffset, sourceFilter, statusFilter);
  }

  async function confirmTrigger(sourceKey: string) {
    if (triggering) return;
    setTriggering(sourceKey);
    setConfirmKey(null);
    setNotice(null);
    try {
      const run = await adminTriggerIngest(sourceKey);
      setNotice({
        kind: run.status === "ok" ? "ok" : "error",
        text:
          run.status === "ok"
            ? `Ingesta de ${sourceKey} completada: ${runCounters(run)}.`
            : `Ingesta de ${sourceKey} fallida: ${run.error ?? "error desconocido"}.`,
      });
      const page = await adminRuns({
        source: sourceFilter || undefined,
        status: statusFilter || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setRuns(page.runs);
      setTotal(page.total);
      setOverview(await adminOverview());
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "unauthorized") {
        pushRef.current("/login");
        return;
      }
      setNotice({
        kind: "error",
        text: err instanceof AdminApiError ? err.message : "No se pudo lanzar la ingesta.",
      });
    } finally {
      setTriggering(null);
    }
  }

  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE_SIZE, total);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:py-8">
      <AdminHeader title="Ingestas" subtitle="Historial de ejecuciones y lanzamiento manual" />

      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
            notice.kind === "error"
              ? "border-critical/30 bg-critical/10 text-critical"
              : "border-success/30 bg-success/10 text-success"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      <section aria-label="Fuentes" className="rounded-xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
          Fuentes y ejecución manual
        </h2>
        {!overview && loading ? (
          <p className="text-sm text-text-secondary" role="status">
            Cargando fuentes…
          </p>
        ) : !overview || overview.sources.length === 0 ? (
          <p className="text-sm text-text-secondary">Sin fuentes registradas.</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-3">
            {overview.sources.map((source) => {
              const manual = canTriggerManually(source.sourceKey);
              const busy = triggering === source.sourceKey;
              return (
                <li key={source.sourceKey} className="rounded-lg border border-border-subtle bg-surface-raised p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{source.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-text-secondary">{source.sourceKey}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-text-secondary">
                    Última ejecución: {formatDateTime(source.lastAttemptAt)}{" "}
                    <span>({timeAgo(source.lastAttemptAt)})</span>
                    {source.lastRunStatus ? ` · ${source.lastRunStatus}` : ""}
                  </p>
                  <div className="mt-3">
                    {!manual ? (
                      <p className="text-xs text-text-secondary">Ejecución manual no disponible.</p>
                    ) : confirmKey === source.sourceKey ? (
                      <div className="space-y-2">
                        <p className="text-xs font-medium">¿Ejecutar la ingesta de {source.sourceKey} ahora?</p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => confirmTrigger(source.sourceKey)}
                            disabled={busy}
                            className="flex-1 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-[#0B0E12] transition-opacity hover:opacity-90 disabled:opacity-60"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKey(null)}
                            disabled={busy}
                            className="flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium hover:border-brand disabled:opacity-60"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmKey(source.sourceKey)}
                        disabled={triggering !== null}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold hover:border-brand disabled:opacity-60"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        {busy ? "Ejecutando…" : "Ejecutar ingesta"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label="Historial" className="mt-4 rounded-xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">Historial</h2>
        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          <div className="block text-xs">
            <label htmlFor="filtro-fuente" className="mb-1 block font-medium text-text-secondary">
              Fuente
            </label>
            <select
              id="filtro-fuente"
              value={sourceFilter}
              onChange={(e) => applyFilters(e.target.value, statusFilter)}
              className="w-full rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm text-text-primary"
            >
              <option value="">Todas</option>
              {(overview?.sources ?? []).map((s) => (
                <option key={s.sourceKey} value={s.sourceKey}>
                  {s.sourceKey}
                </option>
              ))}
            </select>
          </div>
          <div className="block text-xs">
            <label htmlFor="filtro-resultado" className="mb-1 block font-medium text-text-secondary">
              Resultado
            </label>
            <select
              id="filtro-resultado"
              value={statusFilter}
              onChange={(e) => applyFilters(sourceFilter, e.target.value)}
              className="w-full rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm text-text-primary"
            >
              <option value="">Todos</option>
              <option value="running">En curso</option>
              <option value="ok">Correctas</option>
              <option value="error">Fallidas</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-text-secondary" role="status">
            Cargando historial…
          </p>
        ) : error ? (
          <div role="alert" className="rounded-lg border border-critical/30 bg-critical/10 p-4 text-sm text-critical">
            {error}{" "}
            <button type="button" onClick={() => load(offset, sourceFilter, statusFilter)} className="underline">
              Reintentar
            </button>
          </div>
        ) : runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-secondary">Sin ejecuciones registradas para estos filtros.</p>
        ) : (
          <>
            <ul className="space-y-2">
              {runs.map((run) => (
                <li key={run.id}>
                  <Link
                    href={`/ingestas/${run.id}`}
                    className="block rounded-lg border border-border-subtle bg-surface-raised p-3.5 transition-colors hover:border-brand"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-mono text-xs text-text-secondary">{run.sourceKey}</p>
                      <StatusPill state={runState(run.status)} detail={runStatusDetail(run)} />
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-text-secondary" title={run.id}>
                      {`#${run.id}`}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                      <span className="tabular-nums">
                        {formatDateTime(run.startedAt)} · {durationLabel(run)}
                      </span>
                      <span className="text-text-secondary">{runStatusLabel(run.status)}</span>
                      <span className="tabular-nums text-text-secondary">{runCounters(run)}</span>
                    </div>
                    {run.error ? (
                      <p className="mt-1 truncate text-xs text-critical" title={run.error}>
                        {run.error}
                      </p>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-center justify-between gap-3 text-sm">
              <p className="text-xs text-text-secondary tabular-nums">
                {from}–{to} de {total}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => goTo(offset - PAGE_SIZE)}
                  disabled={offset === 0}
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:border-brand disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  onClick={() => goTo(offset + PAGE_SIZE)}
                  disabled={offset + PAGE_SIZE >= total}
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:border-brand disabled:opacity-40"
                >
                  Siguiente
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
