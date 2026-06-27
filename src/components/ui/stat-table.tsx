// Помесячная таблица статистики: период · значение · Δ к прошлому месяцу.
// Рост значения (↑) — красным, снижение (↓) — зелёным (для расхода/затрат рост = хуже).
export type StatRow = { label: string; value: number; delta: number | null };

export function StatTable({
  rows,
  valueLabel,
  periodLabel,
  format,
}: {
  rows: StatRow[];
  valueLabel: string;
  periodLabel: string;
  format: (n: number) => string;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-2xl border border-border text-sm">
      <div className="grid grid-cols-[1fr_auto_4.5rem] items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[11px] uppercase tracking-wide text-muted-foreground">
        <span>{periodLabel}</span>
        <span className="text-right">{valueLabel}</span>
        <span className="text-right">Δ</span>
      </div>
      {rows.map((r, i) => (
        <div
          key={i}
          className="grid grid-cols-[1fr_auto_4.5rem] items-center gap-2 border-b border-border px-3 py-2 last:border-0"
        >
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
      ))}
    </div>
  );
}
