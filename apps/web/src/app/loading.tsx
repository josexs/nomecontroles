import { FilterBarSkeleton, ListRowsSkeleton, PageHeaderSkeleton, Skeleton, StatCardsSkeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando panel…</span>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <PageHeaderSkeleton />
        <Skeleton className="h-4 w-48" />
      </div>
      <div className="rounded-lg border border-border bg-surface px-4 py-3">
        <Skeleton className="h-4 w-full max-w-3xl" />
      </div>
      <StatCardsSkeleton count={4} />
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-7 space-y-4">
          <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-2 h-4 w-72 max-w-full" />
          </div>
          <ListRowsSkeleton rows={4} />
        </div>
        <div className="xl:col-span-5 space-y-4">
          <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="mt-2 h-4 w-64 max-w-full" />
          </div>
          <ListRowsSkeleton rows={3} />
        </div>
      </div>
    </div>
  );
}
