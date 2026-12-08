/**
 * Вид заправки «без привязки» (A9). Решения владельца №601 и №602 от 08.12.2026, по данным
 * Sigma: из 551 непривязанной заправки 412 лежали ДО начала журналов (карту выдавали задолго
 * до первой записи в журнале, машину — до первого закрепления), ещё 41 — у FLEX-водителей,
 * у которых своей машины нет по устройству. Это не нарушения, и красными они топили
 * настоящие дыры.
 *
 * - `journal` — до первой записи журнала карты или до первого закрепления машины за
 *   держателем: сравнить не с чем. Одна спокойная строка на карту.
 * - `flex` — держатель FLEX: «укажите, на какой машине ездил», тоже спокойно.
 * - `real` — дыра в журнале или в закреплениях: находка как прежде.
 *
 * Вид считается по карте, держателю и моменту, а НЕ по привязке строки: строку, которой
 * машину указали руками (`override`), «Подробнее» обязано показать в той же находке, где она
 * была до привязки, — иначе отменить привязку негде.
 */

export type A9Kind = "journal" | "flex" | "real";

export type A9Journal = {
  /** Карта → первый день журнала передач (YYYY-MM-DD, без аннулированных записей). */
  cardStart: ReadonlyMap<string, string>;
  /** Сотрудники с отметкой FLEX. */
  flex: ReadonlySet<string>;
  /** Сотрудник → момент первого закрепления машины (timestamptz). */
  firstAssigned: ReadonlyMap<string, string>;
};

export type A9Row = {
  cardId: string | null;
  employeeId: string | null;
  /** Момент заправки (timestamptz). */
  occurredAt: string;
  /** «2026-09-20T17:16» в поясе организации. */
  occurredLocal: string;
};

export function a9Kind(row: A9Row, j: A9Journal | null | undefined): A9Kind {
  if (!j) return "real";
  const start = row.cardId ? j.cardStart.get(row.cardId) : undefined;
  if (start && row.occurredLocal.slice(0, 10) < start) return "journal";
  if (!row.employeeId) return "real";
  if (j.flex.has(row.employeeId)) return "flex";
  const first = j.firstAssigned.get(row.employeeId);
  if (first && Date.parse(row.occurredAt) < Date.parse(first)) return "journal";
  return "real";
}

/** С какого дня журнал есть для этой строки (только у `journal`): журнал карты или первое закрепление. */
export function a9JournalSince(row: A9Row, j: A9Journal, tzDay: (at: string) => string): string | null {
  const start = row.cardId ? j.cardStart.get(row.cardId) : undefined;
  if (start && row.occurredLocal.slice(0, 10) < start) return start;
  const first = row.employeeId ? j.firstAssigned.get(row.employeeId) : undefined;
  return first ? tzDay(first) : null;
}

/** Вид находки A9 по её деталям: старые находки без поля — настоящие. */
export function a9KindOfFinding(details: Record<string, unknown> | null | undefined): A9Kind {
  const k = details?.kind;
  return k === "journal" || k === "flex" ? k : "real";
}

/**
 * Журнал из сырых строк базы: первая запись журнала карты и первое закрепление каждого
 * сотрудника. Строки — уже без аннулированных.
 */
export function buildA9Journal(
  handovers: readonly { card_id: string; occurred_on: string }[],
  assignments: readonly { employee_id: string | null; assigned_at: string }[],
  flexIds: Iterable<string>,
): A9Journal {
  const cardStart = new Map<string, string>();
  for (const h of handovers) {
    const was = cardStart.get(h.card_id);
    if (!was || h.occurred_on < was) cardStart.set(h.card_id, h.occurred_on);
  }
  const firstAssigned = new Map<string, string>();
  for (const a of assignments) {
    if (!a.employee_id) continue;
    const was = firstAssigned.get(a.employee_id);
    if (!was || Date.parse(a.assigned_at) < Date.parse(was)) firstAssigned.set(a.employee_id, a.assigned_at);
  }
  return { cardStart, flex: new Set(flexIds), firstAssigned };
}
