// src/lib/workshop/repairs-list.ts — чистые правила списка ремонтов (/workshop/repairs).
import { dateIn } from "@/lib/i18n/datetime";
import type { RepairStage } from "./repair-stage";

/** С какого дня открытый ремонт считается «давно висит». */
export const STALE_OPEN_DAYS = 14;

/**
 * День записи ремонта в поясе фирмы. `recorded_at` — timestamptz: его первые десять знаков —
 * дата по UTC, и ремонт, записанный в 00:30 по Берлину, числился бы вчерашним.
 */
function recordedDay(recordedAt: string, tz: string | null | undefined): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(recordedAt)) return recordedAt;
  return Number.isFinite(Date.parse(recordedAt)) ? dateIn(recordedAt, tz) : "";
}

/**
 * Сколько полных дней ремонт открыт: от дня записи до «сегодня» фирмы. Обе даты —
 * календарные и обе в поясе фирмы (`tz`), иначе ночью счёт уходит на день.
 */
export function openDays(recordedAt: string, today: string, tz: string | null | undefined): number {
  const from = Date.parse(`${recordedDay(recordedAt, tz)}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** Завершённых ремонтов в списке по умолчанию: таблица растёт без предела. */
export const DONE_LIMIT = 50;

/**
 * Список приходит новыми сверху. Без `all` и без фильтра по машине показываем не больше
 * `limit` последних завершённых; остальные считаем — на них ссылка «Показать все (N)».
 */
export function capDone<T extends { status: RepairStage }>(
  repairs: T[],
  opts: { all: boolean; vehicleFiltered: boolean; limit?: number },
): { shown: T[]; hidden: number; done: number } {
  const limit = opts.limit ?? DONE_LIMIT;
  // Сколько завершённых всего — это число стоит в «Показать все (N)»: скрыты только они.
  const total = repairs.filter((r) => r.status === "done").length;
  if (opts.all || opts.vehicleFiltered) return { shown: repairs, hidden: 0, done: total };
  let done = 0;
  const shown = repairs.filter((r) => r.status !== "done" || ++done <= limit);
  return { shown, hidden: repairs.length - shown.length, done: total };
}

/**
 * Что показать на месте списка.
 *  - `empty` — у фирмы нет ни одного ремонта, даже отменённого: фильтровать нечего;
 *  - `vehicle_empty` — пришли по ссылке из карточки машины, а ремонтов у неё не было вовсе;
 *  - `list` — фильтры и список (или «по фильтрам пусто»). Сюда же попадает фирма, у которой
 *    есть только отменённые: без фильтров до них было бы не добраться.
 * `cancelledLink` — строка «Отменённые · N»: список без фильтра этапа отменённые прячет.
 * `onlyCancelled` — список пуст потому, что всё отменено, а не потому, что фильтр ничего не нашёл.
 */
export function repairsListView(o: {
  /** Строк в списке после фильтров. */
  shown: number;
  /** Есть ли у фирмы хоть один ремонт, включая отменённые. */
  anyInCompany: boolean;
  /** Отменённых под теми же фильтрами машины и локации. */
  cancelled: number;
  stage?: RepairStage;
  vehicleFiltered: boolean;
  orgFiltered: boolean;
  warranty: boolean;
}): { view: "empty" | "vehicle_empty" | "list"; cancelledLink: boolean; onlyCancelled: boolean } {
  const noNarrowing = !o.stage && !o.warranty;
  const nothingAtAll = o.shown === 0 && o.cancelled === 0 && noNarrowing;
  const view = o.vehicleFiltered && !o.orgFiltered && nothingAtAll ? "vehicle_empty" : o.anyInCompany ? "list" : "empty";
  const listed = view === "list";
  return {
    view,
    cancelledLink: listed && o.cancelled > 0 && o.stage !== "cancelled",
    onlyCancelled: listed && o.shown === 0 && o.cancelled > 0 && noNarrowing,
  };
}

/**
 * Адрес после «Отмена» в форме списка (?new=1 / ?recorded=1): тот же адрес без параметра формы.
 * Фильтры этапа, машины, локации, года и «показать все» остаются — человек возвращается туда,
 * откуда открыл форму, а не в список без фильтров.
 */
export function closeFormHref(pathname: string, search: string): string {
  const q = new URLSearchParams(search);
  q.delete("new");
  q.delete("recorded");
  const qs = q.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** Адрес списка с заданными параметрами; пустые не пишем. */
export function repairsHref(params: Record<string, string | undefined | false>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const qs = q.toString();
  return qs ? `/workshop/repairs?${qs}` : "/workshop/repairs";
}
