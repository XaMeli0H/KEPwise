import { usageLevel, type Level } from "@/lib/platform/limits";

// Одна полоска слева направо: правый край — норма. Цвет по доле от нормы:
// до 75 % зелёный, от 75 % жёлтый, от 90 % красный (решение владельца 13.09).
const BAR: Record<Level, string> = { ok: "bg-success", warn: "bg-warning", crit: "bg-danger" };
const TEXT: Record<Level, string> = { ok: "text-success", warn: "text-warning", crit: "text-danger" };

export function Meter({
  label,
  hint,
  note,
  used,
  limit,
  usedText,
  limitText,
  advice,
  provisional = false,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** Строка под полоской — видна целиком, в отличие от hint рядом с названием. */
  note?: React.ReactNode;
  used: number | null;
  limit: number;
  usedText: string;
  limitText: string;
  /** Что сделать, чтобы поднять лимит или снять нагрузку; показывается в жёлтой и красной зоне. */
  advice?: string;
  /**
   * Замеров слишком мало, чтобы красить. Цифру показываем, но серую и без
   * совета: на трёх замерах p95 — это просто худший из трёх, и красная полоса
   * на ровном месте отучает смотреть на экран.
   */
  provisional?: boolean;
}) {
  const level: Level = used == null || provisional ? "ok" : usageLevel(used, limit);
  const width = used == null || limit <= 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  return (
    <div className="py-2">
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">
          {label}
          {hint && <span className="ml-1 text-xs text-muted-foreground">{hint}</span>}
        </span>
        <span className="shrink-0 tabular-nums">
          <span className={`font-semibold ${provisional ? "text-muted-foreground" : TEXT[level]}`}>
            {usedText}
          </span>
          <span className="text-muted-foreground"> / {limitText}</span>
        </span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${provisional ? "bg-border" : BAR[level]}`}
          style={{ width: `${width}%` }}
        />
      </div>
      {note && <p className="mt-1.5 text-xs text-muted-foreground">{note}</p>}
      {advice && !provisional && level !== "ok" && (
        <p className={`mt-1.5 text-xs ${TEXT[level]}`}>{advice}</p>
      )}
    </div>
  );
}
