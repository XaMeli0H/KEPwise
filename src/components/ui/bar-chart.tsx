// Лёгкий столбчатый график (без сторонних библиотек). Высота столбца ∝ значению.
export function BarChart({
  points,
  format = (n: number) => n.toFixed(0),
}: {
  points: { label: string; value: number; danger?: boolean }[];
  format?: (n: number) => string;
}) {
  if (points.length === 0) return null;
  const max = Math.max(...points.map((p) => p.value), 1);
  const showValues = points.length <= 8;

  return (
    <div>
      <div className="flex h-40 items-end gap-1.5">
        {points.map((p, i) => (
          <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
            {showValues && (
              <span className="mb-0.5 text-[10px] tabular-nums text-muted-foreground">{format(p.value)}</span>
            )}
            <div
              className={`w-full rounded-t ${p.danger ? "bg-danger" : "bg-accent"}`}
              style={{ height: `${Math.max(4, (p.value / max) * 82)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1.5">
        {points.map((p, i) => (
          <span key={i} className="min-w-0 flex-1 text-center text-[10px] tabular-nums text-muted-foreground">
            {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}
