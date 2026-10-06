"use client";

// Прогресс открытого пересчёта по местам (спек 8: «Прогресс, обновление раз в
// 15 с»). Числа считает сервер (placeProgress из count-logic); здесь только
// полосы и обновление, пока вкладка видна. При слепом счёте расхождения не
// показываем: по ним считающий догадался бы о «должно быть».
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";

export interface ProgressRow {
  key: string;
  name: string;
  counted: number;
  total: number;
  differences: number;
  conflicts: number;
}

const REFRESH_MS = 15_000;

export function CountProgress({
  rows,
  showDifferences,
  live,
}: {
  rows: ProgressRow[];
  showDifferences: boolean;
  /** Пересчёт открыт — обновлять раз в 15 с. */
  live: boolean;
}) {
  const { t, tf } = useI18n();
  const router = useRouter();

  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [live, router]);

  const counted = rows.reduce((s, r) => s + r.counted, 0);
  const total = rows.reduce((s, r) => s + r.total, 0);

  return (
    <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div>
        <p className="text-sm font-semibold tabular-nums">{tf("invCountProgress", { done: counted, total })}</p>
        <Bar done={counted} total={total} />
      </div>
      {rows.length > 1 && (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.key} className="text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate">{r.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {r.counted}/{r.total}
                </span>
              </div>
              <Bar done={r.counted} total={r.total} thin />
              {(r.conflicts > 0 || (showDifferences && r.differences > 0)) && (
                <p className="mt-0.5 flex gap-3 text-xs">
                  {showDifferences && r.differences > 0 && (
                    <span className="text-warning">{tf("invCountDifferences", { n: r.differences })}</span>
                  )}
                  {r.conflicts > 0 && <span className="text-danger">{tf("invCountConflicts", { n: r.conflicts })}</span>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {total === 0 && <p className="text-xs text-muted-foreground">{t("invCountPlaceEmpty")}</p>}
    </div>
  );
}

function Bar({ done, total, thin = false }: { done: number; total: number; thin?: boolean }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      className={`mt-1 overflow-hidden rounded-full bg-muted ${thin ? "h-1.5" : "h-2"}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
    >
      <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}
