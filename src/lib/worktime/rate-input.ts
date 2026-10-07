/**
 * Ввод ставок минималки в кабинете платформы (§ 5.4 спека). Чистый модуль.
 *
 * Евро → центы строго: целое число или число с 1–2 знаками после «,» либо «.».
 * Тысячные разделители («1.390,00») здесь не принимаются: ставка — «13,90», граница
 * минджоба — «603», и любая другая запись скорее опечатка («13.900» не станет 13 900 €).
 */

const EURO = /^(\d{1,5})(?:[.,](\d{1,2}))?$/;

/** «13,90» / «13.90» / «603» / «603,00» → центы; всё прочее → null. */
export function parseEuroCents(raw: string): number | null {
  const m = EURO.exec(raw.trim());
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(2, "0");
  return Number(m[1]) * 100 + Number(frac);
}

/** Разумные рамки: ставка 1–100 €/ч, граница минджоба 100–5000 € в месяц. */
export const WAGE_CENTS_RANGE: [number, number] = [100, 10_000];
export const MINIJOB_CENTS_RANGE: [number, number] = [10_000, 500_000];

export interface RateInput {
  validFrom: string;
  wageCents: number;
  minijobLimitCents: number;
  source: string;
}

/** Реальная календарная дата `YYYY-MM-DD`. */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Ставка действует с 1-го числа месяца: месяц учёта считается по одной ставке
 * (rateFor берёт ставку на 1-е число), и ставка «с 15-го» молча пропала бы на месяц.
 */
export function isFirstOfMonth(s: string): boolean {
  return isIsoDate(s) && s.endsWith("-01");
}

/** Ставка в порядке: дата — настоящее 1-е число месяца, суммы — целые центы в рамках. */
export function isValidRateInput(i: RateInput): boolean {
  return (
    isFirstOfMonth(i.validFrom) &&
    Number.isInteger(i.wageCents) &&
    i.wageCents >= WAGE_CENTS_RANGE[0] &&
    i.wageCents <= WAGE_CENTS_RANGE[1] &&
    Number.isInteger(i.minijobLimitCents) &&
    i.minijobLimitCents >= MINIJOB_CENTS_RANGE[0] &&
    i.minijobLimitCents <= MINIJOB_CENTS_RANGE[1]
  );
}
