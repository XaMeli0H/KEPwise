// Помесячная таблица статистики: период · значение · Δ к прошлому месяцу.
// Рост значения (↑) — красным, снижение (↓) — зелёным (для расхода/затрат рост = хуже).
// Больше 10 строк сворачиваются за «показать ещё».
export type StatRow = { label: string; value: number; delta: number | null };

const LIMIT = 10;

export function StatTable({
  rows,
  valueLabel,
  periodLabel,
  format,
  moreLabel,
}: {
  rows: StatRow[];
  valueLabel: string;
  periodLabel: string;
  format: (n: number) => string;
  moreLabel?: string;
}) {
  if (rows.length === 0) return null;

  const cell = "grid grid-cols-[1fr_auto_4.5rem] items-center gap-2 px-3 py-2";
  const row = (r: StatRow, i: number) => (
    <div key={i} className={`${cell} border-t border-border`}>
      <span className="truncate text-muted-foreground">{r.label}</span>
      <span className="text-right font-semibold tabular-nums">{format(r.value)}</span>
      <span className="text-right text-xs tabular-nums">
        {r.delta == null || r.delta === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={r.delta > 0 ? "text-danger" : "text-success"}>
            {r.delta > 0 ? "↑" : "↓"} {format(Math.abs(r.delta))}
          </span>
        )}
      </span>
    </div>
  );

  const visible = rows.slice(0, LIMIT);
  const rest = rows.slice(LIMIT);

  return (
    <div className="overflow-hidden rounded-2xl border border-border text-sm">
      <div className={`${cell} bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground`}>
        <span>{periodLabel}</span>
        <span className="text-right">{valueLabel}</span>
        <span className="text-right">Δ</span>
      </div>
      {visible.map(row)}
      {rest.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-center gap-1 border-t border-border px-3 py-2 text-xs text-muted-foreground hover:text-foreground">
            {moreLabel ?? "···"} ({rest.length})
            <span className="inline-block transition-transform group-open:rotate-90">›</span>
          </summary>
          {rest.map((r, i) => row(r, i + LIMIT))}
        </details>
      )}
    </div>
  );
}
