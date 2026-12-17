import { FilterBarSkeleton, PageHeaderSkeleton, Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Cargando cámaras…</span>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <PageHeaderSkeleton />
        <Skeleton className="h-4 w-44" />
      </div>
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-4">
          <FilterBarSkeleton fields={3} />
          <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="aspect-video w-full rounded-lg" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
        <div className="xl:col-span-8">
          <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="mt-2 h-4 w-56" />
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="rounded-lg border border-border bg-background/40 p-3 space-y-2">
                  <Skeleton className="aspect-video w-full rounded-md" />
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
