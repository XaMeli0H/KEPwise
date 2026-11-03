// src/lib/fuel-audit/period.ts — периоды аудита: счёт Hoyer 1–15 / 16–конец, месяц, квартал, год, свой.
// Даты — ISO-строки включительно, без Date-объектов на границах (полночь по Берлину — не UTC).

export type PeriodPreset = "invoice_1_15" | "invoice_16_end" | "month" | "quarter" | "year" | "custom";
export type Period = { from: string; to: string; preset: PeriodPreset };
const PRESETS: PeriodPreset[] = ["invoice_1_15", "invoice_16_end", "month", "quarter", "year", "custom"];

const pad = (n: number) => String(n).padStart(2, "0");
function ymd(y: number, m: number, d: number): string { return `${y}-${pad(m)}-${pad(d)}`; }
function parts(iso: string): [number, number, number] { const [y, m, d] = iso.split("-").map(Number); return [y, m, d]; }
export function daysInMonth(y: number, m: number): number { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function addDays(iso: string, n: number): string {
  const [y, m, d] = parts(iso); const t = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = parts(a); const [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/** Форма ГГГГ-ММ-ДД и настоящая календарная дата (без переполнения месяца/дня через Date.UTC). */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = parts(s);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function invoicePeriodFor(date: string): { from: string; to: string } {
  const [y, m, d] = parts(date);
  return d <= 15 ? { from: ymd(y, m, 1), to: ymd(y, m, 15) } : { from: ymd(y, m, 16), to: ymd(y, m, daysInMonth(y, m)) };
}

/**
 * Половина месяца, к которой относится СЧЁТ: по большинству его строк, а не по самой
 * ранней дате. Hoyer дописывает в счёт за 16–31 одну-две заправки задним числом из
 * первой половины, и по ранней дате весь счёт уезжал не в ту половину (03.11: D973541
 * за вторую половину октября лёг в первую, «не хватает строк» на 11 843 €). При
 * равенстве — более ранняя половина; без строк — `fallback` (дата документа или счёта).
 */
export function invoicePeriodForRows(dates: readonly string[], fallback: string): { from: string; to: string } {
  const count = new Map<string, { n: number; half: { from: string; to: string } }>();
  for (const d of dates) {
    if (!d) continue;
    const half = invoicePeriodFor(d.slice(0, 10));
    const e = count.get(half.from);
    if (e) e.n += 1;
    else count.set(half.from, { n: 1, half });
  }
  let best: { n: number; half: { from: string; to: string } } | null = null;
  for (const e of [...count.values()].sort((a, b) => a.half.from.localeCompare(b.half.from))) {
    if (!best || e.n > best.n) best = e;
  }
  return best ? best.half : invoicePeriodFor(fallback);
}

/**
 * Какой половине счёта отвечает диапазон — или ни одной. Цену можно завести
 * любыми датами (в сиде это скользящие две недели), а подпись «вторая половина»
 * ставилась по одному признаку «начинается не с первого числа» — и период
 * 07–20 получал заголовок, которого у него нет. Молчание честнее выдумки.
 */
export function invoiceHalfKey(from: string, to: string): "fuelHalfFirst" | "fuelHalfSecond" | null {
  const half = invoicePeriodFor(from);
  if (half.from !== from || half.to !== to) return null;
  return from.endsWith("-01") ? "fuelHalfFirst" : "fuelHalfSecond";
}

/**
 * Моложе ли момент `iso` чем `days` суток. Окно отката выписки: граница функции 151 —
 * `uploaded_at < now() - 30 days`, и экран обещает ровно то, что сделает база. «Сейчас»
 * приходит параметром — чтобы функция осталась чистой (в разметке страницы `Date.now()`
 * запрещён правилом react-hooks/purity) и проверяемой на границе.
 */
export function withinDays(iso: string, days: number, now: Date = new Date()): boolean {
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return false;
  return at >= now.getTime() - days * 86400000;
}

/**
 * Окно отката СЧЁТА — до конца следующего квартала от загрузки, то же, что считает
 * `delete_fuel_invoice` (168): `date_trunc('quarter', uploaded_at) + 6 месяцев − 1 день`.
 * Счёт живёт дольше выписки (30 дней) потому, что это бухгалтерский документ: ошибку в
 * нём находят на закрытии квартала, а не на следующей неделе.
 *
 * Отдельная функция, а не `withinDays(iso, 180)`: у квартала граница календарная, и
 * «180 дней» разошлись бы с базой ровно там, где человеку откажут молча — кнопка есть,
 * а функция кидает `statement_too_old`.
 */
export function withinInvoiceRollback(iso: string, now: Date = new Date()): boolean {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return false;
  const q = Math.floor(at.getUTCMonth() / 3) * 3;
  // День 0 месяца (q+6) — последний день месяца (q+5), то есть конец следующего квартала.
  const deadline = Date.UTC(at.getUTCFullYear(), q + 6, 0);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return today <= deadline;
}

/**
 * Две половинки счёта, которые человек заводит в форме цены: та, в которой мы сейчас, и
 * следующая. «Следующая» — не «плюс полмесяца», а период, начинающийся со дня после конца
 * текущего: у 16–31 это 1–15 следующего месяца, и февраль с 28 днями считается сам.
 */
export function invoicePeriodChoices(today: string): {
  previous: { from: string; to: string };
  current: { from: string; to: string };
  next: { from: string; to: string };
} {
  const current = invoicePeriodFor(today);
  // Предыдущая половина нужна чаще, чем кажется: счёт за 1–15 приходит уже
  // после 16-го, и без этой кнопки цену за него вводили обеими датами вручную.
  // Переход через год и февраль считает `previousPeriod`, своей арифметики дат
  // здесь не заводим — но пресет наружу не отдаём: все три выбора обязаны быть
  // одной формы, иначе форма цены получит от одного из них лишнее поле.
  const preset = current.from.endsWith("-01") ? "invoice_1_15" : "invoice_16_end";
  const prev = previousPeriod({ ...current, preset });
  return {
    previous: { from: prev.from, to: prev.to },
    current,
    next: invoicePeriodFor(addDays(current.to, 1)),
  };
}

export function resolvePeriod(preset: PeriodPreset, anchor: string, custom?: { from: string; to: string }): Period {
  const [y, m] = parts(anchor);
  switch (preset) {
    case "invoice_1_15": return { from: ymd(y, m, 1), to: ymd(y, m, 15), preset };
    case "invoice_16_end": return { from: ymd(y, m, 16), to: ymd(y, m, daysInMonth(y, m)), preset };
    case "month": return { from: ymd(y, m, 1), to: ymd(y, m, daysInMonth(y, m)), preset };
    case "quarter": { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: ymd(y, q, 1), to: ymd(y, q + 2, daysInMonth(y, q + 2)), preset }; }
    case "year": return { from: ymd(y, 1, 1), to: ymd(y, 12, 31), preset };
    case "custom": {
      const from = custom?.from ?? anchor; const to = custom?.to ?? anchor;
      return from <= to ? { from, to, preset } : { from: to, to: from, preset };
    }
  }
}

export function previousPeriod(p: Period): Period {
  const [y, m] = parts(p.from);
  switch (p.preset) {
    case "invoice_1_15": { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: ymd(py, pm, 16), to: ymd(py, pm, daysInMonth(py, pm)), preset: "invoice_16_end" }; }
    case "invoice_16_end": return { from: ymd(y, m, 1), to: ymd(y, m, 15), preset: "invoice_1_15" };
    case "month": return resolvePeriod("month", addDays(p.from, -1));
    case "quarter": return resolvePeriod("quarter", addDays(p.from, -1));
    case "year": return resolvePeriod("year", addDays(p.from, -1));
    case "custom": { const len = daysBetween(p.from, p.to) + 1; return { from: addDays(p.from, -len), to: addDays(p.from, -1), preset: "custom" }; }
  }
}

/** Зеркало previousPeriod: половинки счёта чередуются внутри месяца, остальное — следом за `to`. */
export function nextPeriod(p: Period): Period {
  const [y, m] = parts(p.from);
  switch (p.preset) {
    case "invoice_1_15": return { from: ymd(y, m, 16), to: ymd(y, m, daysInMonth(y, m)), preset: "invoice_16_end" };
    case "invoice_16_end": { const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1; return { from: ymd(ny, nm, 1), to: ymd(ny, nm, 15), preset: "invoice_1_15" }; }
    case "month": return resolvePeriod("month", addDays(p.to, 1));
    case "quarter": return resolvePeriod("quarter", addDays(p.to, 1));
    case "year": return resolvePeriod("year", addDays(p.to, 1));
    case "custom": { const len = daysBetween(p.from, p.to) + 1; return { from: addDays(p.to, 1), to: addDays(p.to, len), preset: "custom" }; }
  }
}

export function sameLastYear(p: Period): Period {
  const [y, m, d] = parts(p.from);
  const from = ymd(y - 1, m, Math.min(d, daysInMonth(y - 1, m)));
  if (p.preset === "custom") { const len = daysBetween(p.from, p.to); return { from, to: addDays(from, len), preset: "custom" }; }
  return resolvePeriod(p.preset, from);
}

export function periodFromSearch(params: { preset?: string; anchor?: string; from?: string; to?: string }, today: string): Period {
  const anchor = params.anchor && isIsoDate(params.anchor) ? params.anchor : today;
  const preset = PRESETS.includes(params.preset as PeriodPreset) ? (params.preset as PeriodPreset) : (parts(anchor)[2] <= 15 ? "invoice_1_15" : "invoice_16_end");
  if (preset === "custom" && params.from && params.to && isIsoDate(params.from) && isIsoDate(params.to)) {
    return resolvePeriod("custom", anchor, { from: params.from, to: params.to });
  }
  return resolvePeriod(preset === "custom" ? "month" : preset, anchor);
}
