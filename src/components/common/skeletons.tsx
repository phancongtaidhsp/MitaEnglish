import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer } from "./page";

export function PageSkeleton({ tiles = 4, blocks = 2 }: { tiles?: number; blocks?: number }) {
  return (
    <PageContainer>
      <div aria-busy="true" aria-label="Loading">
        <Skeleton className="mb-2 h-4 w-32" />
        <Skeleton className="mb-8 h-8 w-72" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: tiles }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {Array.from({ length: blocks }).map((_, i) => (
            <Skeleton key={i} className="h-64 rounded-2xl" />
          ))}
        </div>
      </div>
    </PageContainer>
  );
}

/** Skeleton for the distraction-free session/review layout: a thin header and one card. */
export function FocusSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="mx-auto w-full max-w-3xl px-4 pt-4">
      <div className="flex items-center gap-3 border-b pb-3">
        <Skeleton className="size-8 rounded-lg" />
        <Skeleton className="h-2 flex-1 rounded-full" />
        <Skeleton className="size-8 rounded-lg" />
      </div>
      <Skeleton className="mx-auto mt-10 h-80 max-w-2xl rounded-3xl" />
    </div>
  );
}
