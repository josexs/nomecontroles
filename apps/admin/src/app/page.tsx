import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, Camera, Database, Gauge, Radio, ShieldCheck } from "lucide-react";
import { AdminApiError, adminMe, adminOverview } from "@/lib/api";
import { formatDateTime, timeAgo } from "@/lib/format";
import { apiState, mongoState, sourceState, type AdminOverview as Overview } from "@/lib/status";
import { LogoutButton } from "@/components/logout-button";
import { StatusPill } from "@/components/status-pill";

export const metadata = {
  title: "Panel",
};

export const dynamic = "force-dynamic";

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">{title}</h2>
      {children}
    </section>
  );
}

function StatCard({ label, value, icon: Icon }: { label: string; value: number; icon: typeof Activity }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center gap-2 text-text-secondary">
        <Icon className="h-4 w-4" aria-hidden="true" />
        <p className="text-xs font-medium">{label}</p>
      </div>
      <p className="mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight">{value.toLocaleString("es-ES")}</p>
    </div>
  );
}

export default async function DashboardPage() {
  const cookieHeader = (await cookies()).toString();

  try {
    await adminMe(cookieHeader);
  } catch {
    redirect("/login");
  }

  let overview: Overview;
  try {
    overview = await adminOverview(cookieHeader);
  } catch (err) {
    if (err instanceof AdminApiError && err.code === "unauthorized") redirect("/login");
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-10">
        <div role="alert" className="rounded-xl border border-critical/30 bg-critical/10 p-6">
          <h1 className="font-display text-lg font-semibold">No se pudo cargar el estado</h1>
          <p className="mt-1 text-sm text-text-secondary">
            {err instanceof AdminApiError ? err.message : "Error inesperado al contactar con la API."} Comprueba que el
            backend está en marcha y recarga la página.
          </p>
          <Link
            href="/"
            className="mt-4 inline-block rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:border-brand"
          >
            Reintentar
          </Link>
        </div>
      </main>
    );
  }

  const mongo = overview.mongo;
  const mongoDetail =
    mongo.backend === "mongodb"
      ? mongo.connected
        ? mongo.latencyMs != null
          ? `${Math.round(mongo.latencyMs)} ms`
          : "Conectado"
        : "Sin conexión"
      : "Memoria local (sin MongoDB)";

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand/15 text-brand">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">Panel de operación</h1>
            <p className="text-xs text-text-secondary">Estado real del sistema · {formatDateTime(overview.api.time)}</p>
          </div>
        </div>
        <LogoutButton />
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Estado general">
          <ul className="space-y-3 text-sm">
            <li className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-text-secondary">
                <Activity className="h-4 w-4" aria-hidden="true" /> API {overview.api.service}
              </span>
              <StatusPill state={apiState(overview.api.status)} />
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-text-secondary">
                <Database className="h-4 w-4" aria-hidden="true" /> MongoDB
              </span>
              <StatusPill state={mongoState(mongo)} detail={mongoDetail} />
            </li>
          </ul>
        </Panel>

        <Panel title="Recuentos (colecciones reales)">
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Incidencias" value={overview.counts.incidents} icon={Radio} />
            <StatCard label="Cámaras" value={overview.counts.cameras} icon={Camera} />
            <StatCard label="Controles" value={overview.counts.speedControls} icon={Gauge} />
          </div>
        </Panel>
      </div>

      <div className="mt-4">
        <Panel title="Ingestas por fuente">
          {overview.sources.length === 0 ? (
            <p className="text-sm text-text-secondary">Sin fuentes registradas.</p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-3">
              {overview.sources.map((source) => (
                <li key={source.sourceKey} className="rounded-lg border border-border-subtle bg-surface-raised p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{source.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-text-secondary">{source.sourceKey}</p>
                    </div>
                    <StatusPill state={sourceState(source)} />
                  </div>
                  <dl className="mt-3 space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-text-secondary">Último éxito</dt>
                      <dd className="tabular-nums" title={source.lastSuccessAt ?? ""}>
                        {formatDateTime(source.lastSuccessAt)}{" "}
                        <span className="text-text-secondary">({timeAgo(source.lastSuccessAt)})</span>
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-text-secondary">Último intento</dt>
                      <dd className="tabular-nums" title={source.lastAttemptAt ?? ""}>
                        {formatDateTime(source.lastAttemptAt)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-text-secondary">Último resultado</dt>
                      <dd>
                        {source.lastRunStatus ?? "—"}
                        {source.lastRecordCount != null ? ` · ${source.lastRecordCount} reg.` : ""}
                        {source.lastDurationMs != null ? ` · ${source.lastDurationMs} ms` : ""}
                      </dd>
                    </div>
                    {source.lastError ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-text-secondary">Último error</dt>
                        <dd className="max-w-[60%] truncate text-right text-critical" title={source.lastError}>
                          {source.lastError}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <p className="mt-4 text-xs text-text-secondary">
        Datos servidos por la API en tiempo real. Sin datos de una fuente significa que aún no hay ingesta registrada, no
        que el sistema esté sano.
      </p>
    </main>
  );
}
