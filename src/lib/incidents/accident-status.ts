// src/lib/incidents/accident-status.ts — статус ДТП и корзина чипа.
//
// Статус НЕ хранится, как и у штрафа (спек § 4.1, то же правило): хранить его
// рядом с датами значит однажды получить «урегулировано» без даты.
//
// Без I/O: список, карточка, карточка машины и лента читают правило отсюда.

export type AccidentStatus = "voided" | "settled" | "reported" | "ready" | "draft";

export interface AccidentStatusInput {
  voided_at: string | null;
  settled_on: string | null;
  insurer_reported_on: string | null;
  /** Собранный Unfallbericht — видимый шаг вперёд, и человеку его надо показать. */
  report_path: string | null;
}

export function accidentStatus(a: AccidentStatusInput): AccidentStatus {
  if (a.voided_at) return "voided";
  if (a.settled_on) return "settled";
  if (a.insurer_reported_on) return "reported";
  if (a.report_path) return "ready";
  return "draft";
}

export type AccidentBucket = "to_report" | "in_progress" | "closed";

/**
 * Корзина чипа — РОВНО ОДНА на ДТП: корзины не пересекаются, поэтому числа на
 * чипах складываются в общее число строк, и человек не ищет, где «потерялось»
 * происшествие, попавшее сразу в два фильтра (то же правило, что у fineBucket).
 */
export function accidentBucket(a: AccidentStatusInput): AccidentBucket {
  if (a.voided_at || a.settled_on) return "closed";
  if (a.insurer_reported_on) return "in_progress";
  return "to_report";
}
