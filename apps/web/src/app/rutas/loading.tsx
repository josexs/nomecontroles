import { PageHeaderSkeleton, Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando rutas…</span>
      <PageHeaderSkeleton />
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-4 rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-32 rounded-lg" />
        </div>
        <div className="xl:col-span-8 rounded-xl border border-border bg-surface overflow-hidden">
          <div className="h-[60vh] min-h-[360px] bg-surface-raised/40" />
        </div>
      </div>
    </div>
  );
}
