function Sk({ className }: { className: string }) {
  return <div aria-hidden="true" className={`animate-pulse motion-reduce:animate-none rounded-md bg-surface-raised/80 ${className}`} />;
}

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-10 px-4 py-5 sm:px-6 sm:py-8" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando estadísticas…</span>

      {/* Hero */}
      <div className="overflow-hidden rounded-[28px] border border-border bg-[#0E1319] px-6 py-7 sm:px-8 sm:py-9">
        <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div className="space-y-4">
            <Sk className="h-3 w-28" />
            <Sk className="h-12 w-full max-w-xl" />
            <Sk className="h-4 w-full max-w-lg" />
            <Sk className="h-4 w-4/5 max-w-md" />
            <div className="flex gap-3 pt-2"><Sk className="h-8 w-44 rounded-full" /><Sk className="h-8 w-44 rounded-full" /></div>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-black/20 p-5">
            <Sk className="h-3 w-28" />
            <Sk className="mt-4 h-14 w-32" />
            <Sk className="mt-4 h-4 w-full" />
            <Sk className="mt-2 h-4 w-3/4" />
          </div>
        </div>
      </div>

      {/* Freshness */}
      <div className="space-y-4">
        <Sk className="h-3 w-28" />
        <Sk className="h-6 w-44" />
        <div className="grid gap-3 md:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-3">
              <Sk className="h-3 w-28" />
              <Sk className="mt-2 h-3 w-40" />
            </div>
          ))}
        </div>
      </div>

      {/* KPIs */}
      <div className="space-y-5">
        <Sk className="h-3 w-20" />
        <Sk className="h-8 w-56" />
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-2xl border border-border bg-surface p-6"><Sk className="h-3 w-32" /><Sk className="mt-5 h-14 w-28" /><Sk className="mt-4 h-4 w-full max-w-xs" /></div>
          <div className="lg:col-span-7 rounded-2xl border border-border bg-surface p-6"><Sk className="h-3 w-40" /><Sk className="mt-5 h-14 w-28" /><Sk className="mt-4 h-4 w-full max-w-sm" /></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-12 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-border bg-surface/70 px-4 py-4"><Sk className="h-3 w-24" /><Sk className="mt-3 h-8 w-20" /><Sk className="mt-3 h-3 w-full" /></div>
            ))}
          </div>
        </div>
      </div>

      {/* Incidents + map placeholders */}
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-7 rounded-2xl border border-border bg-surface p-6"><Sk className="h-4 w-28" /><div className="mt-6 grid gap-3 sm:grid-cols-2">{Array.from({length:6}).map((_,i)=><Sk key={i} className="h-20 w-full rounded-xl" />)}</div></div>
        <div className="xl:col-span-5 rounded-2xl border border-border bg-surface p-6"><Sk className="h-4 w-24" /><div className="mt-6 space-y-3">{Array.from({length:4}).map((_,i)=><Sk key={i} className="h-14 w-full rounded-lg" />)}</div></div>
      </div>

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8 rounded-2xl border border-border bg-surface p-5">
          <Sk className="h-4 w-48" />
          <Sk className="mt-4 h-[420px] w-full rounded-xl sm:h-[520px]" />
        </div>
        <div className="xl:col-span-4 rounded-2xl border border-border bg-surface p-6">
          <Sk className="h-4 w-44" />
          <div className="mt-6 space-y-3">{Array.from({length:8}).map((_,i)=><Sk key={i} className="h-6 w-full" />)}</div>
        </div>
      </div>
    </div>
  );
}
