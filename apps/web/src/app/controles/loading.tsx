import { FilterBarSkeleton, ListRowsSkeleton, PageHeaderSkeleton, Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando controles de velocidad…</span>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <PageHeaderSkeleton />
        <Skeleton className="h-4 w-48" />
      </div>
      <FilterBarSkeleton fields={4} />
      <div className="rounded-xl border border-border bg-surface">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="mt-2 h-4 w-56" />
        </div>
        <ListRowsSkeleton rows={6} />
      </div>
    </div>
  );
}
