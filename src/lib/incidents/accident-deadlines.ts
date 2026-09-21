// src/lib/incidents/accident-deadlines.ts — «сообщить страховой в 7 дней».
//
// Срок один (спек § 3.3): occurred_at + 7 дней, гаснет датой insurer_reported_on.
// Считается от КАЛЕНДАРНОГО дня ДТП в поясе фирмы (dateIn), а не от момента:
// страховая считает днями, а не часами, и столкновение в 23:50 по Берлину
// принадлежит берлинскому дню.
//
// Окно показа у ДТП шире, чем у штрафа. У штрафа срок бывает за месяцы вперёд,
// и предупреждение за три дня оправдано. Здесь всего семь дней — спрятать
// строку на первые четыре значит спрятать её большую часть ровно тогда, когда
// сообщить ещё легко и бесплатно.
import { daysBetween } from "./fine-deadlines";

export const ACCIDENT_REPORT_DAYS = 7;
/** Ближе этого — уже не просто напоминание (совпадает с FINE_SOON_DAYS по смыслу). */
export const ACCIDENT_SOON_DAYS = 3;

export type AccidentDeadlineKind = "insurer_report";

export interface AccidentDeadline {
  kind: AccidentDeadlineKind;
  date: string;
  /** Дней до срока; ≤ 0 — уже наступил. */
  daysLeft: number;
  severity: "red" | "yellow";
}

export interface AccidentDeadlineInput {
  /** День ДТП в поясе фирмы (YYYY-MM-DD) — считает вызывающий через dateIn. */
  occurredDay: string;
  insurer_reported_on: string | null;
  voided_at: string | null;
}

/** Календарная дата «сообщить до». Считаем от полуночи UTC: обе стороны — даты. */
export function insurerDueOn(occurredDay: string): string | null {
  const t = Date.parse(`${occurredDay}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + ACCIDENT_REPORT_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export function accidentDeadlines(a: AccidentDeadlineInput, today: string): AccidentDeadline[] {
  if (a.voided_at || a.insurer_reported_on) return [];
  const date = insurerDueOn(a.occurredDay);
  if (!date) return [];
  const daysLeft = daysBetween(today, date);
  return [{ kind: "insurer_report", date, daysLeft, severity: daysLeft < 0 ? "red" : "yellow" }];
}
