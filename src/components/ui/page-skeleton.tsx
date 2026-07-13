// Shared loading skeleton for route segments. Rendered by each section's
// loading.tsx so navigation shows an instant frame instead of a blank wait
// while the server component streams in.
export function PageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="shimmer h-7 w-40 animate-pulse rounded-lg bg-card" />
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="shimmer h-24 animate-pulse rounded-2xl bg-card" />
        ))}
      </div>
    </div>
  );
}
