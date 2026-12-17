import { Skeleton, PageHeaderSkeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1800px] space-y-5 px-4 py-5 sm:px-6 sm:py-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando mapa…</span>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <PageHeaderSkeleton />
        <Skeleton className="h-8 w-40" />
      </div>
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-4">
          <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-4 w-48" />
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full rounded-lg" />
            ))}
          </div>
          <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3">
            <Skeleton className="h-5 w-20" />
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        </div>
        <div className="xl:col-span-8">
          <div className="rounded-xl border border-border bg-surface overflow-hidden">
            <div className="border-b border-border px-4 py-3 flex items-center justify-between gap-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-8 w-28" />
            </div>
            <div className="h-[70vh] min-h-[420px] bg-surface-raised/40 flex items-center justify-center">
              <div className="text-center space-y-3">
                <Skeleton className="mx-auto h-10 w-10 rounded-full" />
                <Skeleton className="mx-auto h-4 w-40" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
