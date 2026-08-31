// Лёгкий столбчатый график расхода по месяцам (без сторонних библиотек).
// Высота столбца ∝ значению; аномальные месяцы подсвечены красным.
import { formatNumber } from "@/lib/i18n/datetime";

export function FuelChart({
  points,
  locale = "de",
}: {
  points: { label: string; value: number; anomaly?: boolean }[];
  locale?: string;
}) {
  if (points.length === 0) return null;
  const max = Math.max(...points.map((p) => p.value), 1);
  const showValues = points.length <= 8; // при многих столбцах подписи слипаются — прячем

  return (
    <div>
      <div className="flex h-40 items-end gap-1.5">
        {points.map((p, i) => (
          <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
            {showValues && (
              <span className="mb-0.5 text-[10px] tabular-nums text-muted-foreground">
                {formatNumber(p.value, locale, 1)}
              </span>
            )}
            <div
              className={`w-full rounded-t ${p.anomaly ? "bg-danger" : "bg-accent"}`}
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
