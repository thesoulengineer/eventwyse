export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="my-3 h-5 animate-pulse rounded bg-neutral-100" />
      ))}
    </div>
  )
}
