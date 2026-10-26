// src/lib/incidents/fine-deadlines.ts — сроки штрафа, о которых надо напомнить.
//
// Два срока (спек § 3.3):
//   • Anhörungsbogen — вернуть ответ органу. Срок стоит В ПИСЬМЕ и здесь НЕ
//     вычисляется: «получение + 7» — только подсказка при вводе, и только когда
//     человек отметил письмо как Anhörungsbogen. У парковочного штрафа
//     (Halterhaftung) ответа не бывает вовсе, и пустой срок там — норма.
//   • Оплата — payment_due_on.
//
// Оплату гасит и forwarded_on: «переотправлен водителю» значит штраф переписан
// на водителя, фирме платить нечего (спек § 7.4).
//
// Гасить срок любой из дат исхода обязательно: иначе оплаченный парковочный штраф
// краснеет вечно, и человек ставит ложную «передачу в орган», чтобы замолчало.
//
// Без I/O: одно правило для ленты напоминаний, списка и карточки.

export interface FineDeadlineInput {
  hearing_due_on: string | null;
  payment_due_on: string | null;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  voided_at: string | null;
}

export type FineDeadlineKind = "hearing" | "payment";

export interface FineDeadline {
  kind: FineDeadlineKind;
  date: string;
  /** Дней до срока; ≤ 0 — уже наступил. */
  daysLeft: number;
  severity: "red" | "yellow";
}

/** Ближе этого — предупреждение (спек § 3.3: «≤ 3 дня»). */
export const FINE_SOON_DAYS = 3;
/** Anhörungsbogen: семь дней с получения — подсказка при вводе, не расчёт срока. */
export const HEARING_HINT_DAYS = 7;

/** Срок оплаты по закону: предупреждение (Verwarnung) — неделя. */
export const PAYMENT_DUE_VERWARNUNG_DAYS = 7;
/** Срок оплаты по закону: Bußgeldbescheid — две недели на возражение плюс запас, 28 дней. */
export const PAYMENT_DUE_BESCHEID_DAYS = 28;
/** Предупреждение выносится на сумму не выше 55 €. */
export const VERWARNUNG_MAX_AMOUNT = 55;

/** Дней между календарными датами YYYY-MM-DD. Отрицательное — срок прошёл. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Подсказка «до какого числа ответить». Даты получения нет — подсказывать нечего.
 *
 * Считаем от полуночи UTC: обе стороны — календарные даты без времени, и перевод
 * туда-обратно через пояс фирмы только добавил бы смещение, которого в письме нет.
 */
export function suggestHearingDue(receivedOn: string | null | undefined): string | null {
  if (!receivedOn) return null;
  const t = Date.parse(`${receivedOn}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + HEARING_HINT_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Подсказка «до какого числа платить»: сумма ≤ 55 € — предупреждение, +7 дней;
 * больше или суммы нет — Bescheid, +28. Арифметика та же, что у
 * `suggestHearingDue`: полночь UTC, без пояса. Даты получения нет — null.
 */
export function suggestPaymentDue(receivedOn: string | null, amount: number | null): string | null {
  if (!receivedOn) return null;
  const t = Date.parse(`${receivedOn}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  const days =
    amount != null && amount <= VERWARNUNG_MAX_AMOUNT
      ? PAYMENT_DUE_VERWARNUNG_DAYS
      : PAYMENT_DUE_BESCHEID_DAYS;
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Сроки, о которых стоит сказать сегодня. «Сегодня» приходит параметром —
 * календарным днём в поясе фирмы (`todayIn`), чтобы в час ночи по Берлину срок
 * не считался вчерашним днём.
 */
export function fineDeadlines(f: FineDeadlineInput, today: string): FineDeadline[] {
  const out: FineDeadline[] = [];
  const closed = Boolean(f.voided_at || f.paid_on || f.appealed_on);

  // Ответ органу гасит и сам ответ (forwarded_on), и любой исход.
  if (f.hearing_due_on && !closed && !f.forwarded_on) {
    const daysLeft = daysBetween(today, f.hearing_due_on);
    if (daysLeft <= FINE_SOON_DAYS) {
      out.push({
        kind: "hearing",
        date: f.hearing_due_on,
        daysLeft,
        severity: daysLeft < 0 ? "red" : "yellow",
      });
    }
  }

  // Ответ органу оплату не гасит (орган ответит, платить придётся), а вот
  // переотправка водителю гасит: штраф переписан на него.
  if (f.payment_due_on && !closed && !f.forwarded_on) {
    const daysLeft = daysBetween(today, f.payment_due_on);
    if (daysLeft <= FINE_SOON_DAYS) {
      out.push({
        kind: "payment",
        date: f.payment_due_on,
        daysLeft,
        severity: daysLeft < 0 ? "red" : "yellow",
      });
    }
  }

  return out;
}
