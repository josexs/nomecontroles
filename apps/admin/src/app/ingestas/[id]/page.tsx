"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AdminApiError, adminMe, adminRun, type AdminRun } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { runCounters, runState, runStatusDetail, runStatusLabel } from "@/lib/runs";
import { AdminHeader } from "@/components/admin-header";
import { StatusPill } from "@/components/status-pill";

export default function IngestaDetailPage() {
  const params = useParams<{ id: string }>();
  const runId = params.id;
  const router = useRouter();
  // Stable navigation handle (see IngestasPage): the effect below must not
  // re-fire just because the router/params object identity changes.
  const pushRef = useRef(router.push);
  pushRef.current = router.push;
  const [run, setRun] = useState<AdminRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"not_found" | string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        await adminMe();
        const data = await adminRun(runId);
        if (!cancelled) setRun(data);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof AdminApiError && err.code === "unauthorized") {
          pushRef.current("/login");
          return;
        }
        if (err instanceof AdminApiError && err.code === "not_found") {
          setError("not_found");
          return;
        }
        setError(err instanceof AdminApiError ? err.message : "Error inesperado al contactar con la API.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [runId]);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:py-8">
      <AdminHeader title="Detalle de ejecución" subtitle={params.id} />

      {loading ? (
        <p className="py-6 text-center text-sm text-text-secondary" role="status">
          Cargando ejecución…
        </p>
      ) : error === "not_found" ? (
        <div role="alert" className="rounded-xl border border-border bg-surface p-6">
          <h2 className="font-display text-lg font-semibold">Registro no encontrado</h2>
          <p className="mt-1 text-sm text-text-secondary">
            No existe ninguna ejecución con este identificador.
          </p>
          <Link
            href="/ingestas"
            className="mt-4 inline-block rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:border-brand"
          >
            Volver al historial
          </Link>
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-critical/30 bg-critical/10 p-6">
          <h2 className="font-display text-lg font-semibold">No se pudo cargar la ejecución</h2>
          <p className="mt-1 text-sm text-text-secondary">{error}</p>
          <Link
            href="/ingestas"
            className="mt-4 inline-block rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:border-brand"
          >
            Volver al historial
          </Link>
        </div>
      ) : run ? (
        <section className="rounded-xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">{run.sourceName}</p>
              <p className="mt-0.5 font-mono text-[11px] text-text-secondary">{run.sourceKey}</p>
            </div>
            <StatusPill state={runState(run.status)} detail={runStatusDetail(run)} />
          </div>
          <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-text-secondary">Resultado</dt>
              <dd className="mt-0.5">{runStatusLabel(run.status)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-secondary">Origen del lanzamiento</dt>
              <dd className="mt-0.5">{run.trigger === "manual" ? "Manual" : "Programada"}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-secondary">Inicio</dt>
              <dd className="mt-0.5 tabular-nums">{formatDateTime(run.startedAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-secondary">Finalización</dt>
              <dd className="mt-0.5 tabular-nums">{formatDateTime(run.finishedAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-secondary">Duración</dt>
              <dd className="mt-0.5 tabular-nums">
                {run.durationMs != null ? `${(run.durationMs / 1000).toFixed(1)} s` : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-secondary">Registros</dt>
              <dd className="mt-0.5 tabular-nums">{runCounters(run)}</dd>
            </div>
            {run.error ? (
              <div className="sm:col-span-2">
                <dt className="text-xs text-text-secondary">Error</dt>
                <dd className="mt-0.5 break-words text-critical">{run.error}</dd>
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <dt className="text-xs text-text-secondary">Identificador</dt>
              <dd className="mt-0.5 break-all font-mono text-xs">{run.id}</dd>
            </div>
          </dl>
          <Link
            href="/ingestas"
            className="mt-5 inline-block rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:border-brand"
          >
            Volver al historial
          </Link>
        </section>
      ) : (
        <div role="alert" className="rounded-xl border border-border bg-surface p-6">
          <h2 className="font-display text-lg font-semibold">Registro no encontrado</h2>
          <p className="mt-1 text-sm text-text-secondary">
            No existe ninguna ejecución con este identificador.
          </p>
          <Link
            href="/ingestas"
            className="mt-4 inline-block rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:border-brand"
          >
            Volver al historial
          </Link>
        </div>
      )}
    </main>
  );
}
