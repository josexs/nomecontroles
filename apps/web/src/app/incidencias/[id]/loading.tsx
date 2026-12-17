import { Skeleton, SkeletonText, SkeletonTitle } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-5 px-4 py-5 sm:px-6 sm:py-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando incidencia…</span>
      <Skeleton className="h-4 w-36" />
      <div className="space-y-3">
        <Skeleton className="h-3 w-32" />
        <SkeletonTitle className="h-9 w-96" />
        <SkeletonText className="h-4 w-72 max-w-full" />
      </div>
      <div className="rounded-lg border border-border bg-surface px-4 py-3">
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="rounded-xl border border-border bg-surface">
        <div className="border-b border-border px-4 py-4 sm:px-5 space-y-3">
          <div className="flex gap-2"><Skeleton className="h-6 w-16" /><Skeleton className="h-5 w-24" /><Skeleton className="h-5 w-20" /></div>
          <Skeleton className="h-4 w-full max-w-2xl" />
        </div>
        <div className="grid gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-4 w-40 max-w-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
