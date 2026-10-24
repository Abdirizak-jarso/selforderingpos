/** Loading placeholders. They keep the page's shape while data arrives, which feels faster than a blank screen. */

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`skeleton ${className}`} />;
}

function Status({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-label="Loading" data-testid="skeleton" className={className}>
      <span className="sr-only">Loading…</span>
      {children}
    </div>
  );
}

/** The customer's menu: header, category tabs and a few item rows with a photo on the right. */
export function MenuSkeleton() {
  return (
    <Status className="min-h-dvh">
      <div className="border-b border-black/[0.06] bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <Skeleton className="h-9 w-9 !rounded-full" />
          <Skeleton className="h-5 w-28" />
          <Skeleton className="ml-auto h-4 w-14" />
        </div>
      </div>
      <div className="border-b border-black/[0.06] bg-white">
        <div className="mx-auto flex max-w-2xl gap-5 px-4 py-3.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-14" />
        </div>
      </div>
      <div className="mx-auto max-w-2xl px-4 pt-8">
        <Skeleton className="h-5 w-32" />
        <div className="mt-2 divide-y divide-black/[0.06]">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-start gap-4 py-4">
              <div className="flex-1 space-y-2.5">
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-4 w-16" />
              </div>
              <Skeleton className="h-[96px] w-[96px] shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </Status>
  );
}

/** The waiter's grid of table cards. */
export function BoardSkeleton({ count = 6 }: { count?: number }) {
  return (
    <Status className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card space-y-4 p-4">
          <div className="flex items-start justify-between">
            <div className="space-y-2">
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-9 w-12" />
            </div>
            <Skeleton className="h-6 w-24 !rounded-full" />
          </div>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-12 w-full" />
        </div>
      ))}
    </Status>
  );
}

/** A generic admin page: a title block and a few content blocks. */
export function PageSkeleton() {
  return (
    <Status className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="col-span-2 h-24 sm:col-span-1" />
      </div>
      <Skeleton className="h-64 w-full !rounded-2xl" />
    </Status>
  );
}
