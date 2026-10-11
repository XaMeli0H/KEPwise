// src/lib/workshop/repairs-list.ts — чистые правила списка ремонтов (/workshop/repairs).
import type { RepairStage } from "./repair-stage";

/** Завершённых ремонтов в списке по умолчанию: таблица растёт без предела. */
export const DONE_LIMIT = 50;

/**
 * Список приходит новыми сверху. Без `all` и без фильтра по машине показываем не больше
 * `limit` последних завершённых; остальные считаем — на них ссылка «Показать все (N)».
 */
export function capDone<T extends { status: RepairStage }>(
  repairs: T[],
  opts: { all: boolean; vehicleFiltered: boolean; limit?: number },
): { shown: T[]; hidden: number } {
  const limit = opts.limit ?? DONE_LIMIT;
  if (opts.all || opts.vehicleFiltered) return { shown: repairs, hidden: 0 };
  let done = 0;
  const shown = repairs.filter((r) => r.status !== "done" || ++done <= limit);
  return { shown, hidden: repairs.length - shown.length };
}

/** Адрес списка с заданными параметрами; пустые не пишем. */
export function repairsHref(params: Record<string, string | undefined | false>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const qs = q.toString();
  return qs ? `/workshop/repairs?${qs}` : "/workshop/repairs";
}
