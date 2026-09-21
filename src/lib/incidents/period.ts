// src/lib/incidents/period.ts — период статистики штрафов и окно «за 12 месяцев».
//
// Границы здесь КАЛЕНДАРНЫЕ и приходят строками «ГГГГ-ММ-ДД»: «сегодня» считает
// `todayIn(tz)` в поясе фирмы, а дальше вся арифметика идёт по строкам. Ни один
// `Date` в локальном поясе сервера тут не появляется — на Vercel он UTC, и «год»
// на границе полуночи по Берлину начинался бы вчера.
//
// Арифметика дат живёт в модуле, как в `tourenplanung/week.ts` и
// `fuel-audit/period.ts`: единого «сегодня-минус-месяц» в продукте нет, а тянуть
// топливный модуль в штрафы ради двух строк значит связать их навсегда.
//
// Отсечку по дням делает `fineStatsByDriver` в поясе фирмы; этот файл только
// называет границы, которые видит человек на экране.

/** Три выбора периода. `custom` берёт `from`/`to` из адреса. */
export type FinePeriodPreset = "year" | "months12" | "custom";

export interface FinePeriod {
  preset: FinePeriodPreset;
  /** Первый день периода включительно, «ГГГГ-ММ-ДД». */
  from: string;
  /** Последний день периода включительно. */
  to: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Форма и настоящая календарная дата: «2026-02-31» формой проходит, а датой — нет. */
export function isFineDate(s: string | undefined | null): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Сдвиг на сутки — только для расширения окна запроса, не для показа. */
export function shiftDay(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * Тот же день N месяцев назад. 29 февраля Date.UTC нормализует в 1 марта —
 * окно «12 месяцев» при этом остаётся окном в 12 месяцев, а не обрывается
 * ошибкой на високосном дне.
 */
export function monthsBack(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 - months, d));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * Период из адреса. Умолчание — «12 месяцев»: вопрос «кто копит штрафы» задают
 * про последний год работы, а не про календарный год, который в январе пуст.
 *
 * Свой период с перепутанными концами не отвергаем, а разворачиваем: человек,
 * который ввёл «с 30.09 по 01.09», хотел сентябрь, и пустая таблица ему об этом
 * не скажет.
 */
export function finePeriodFromSearch(
  sp: { period?: string; from?: string; to?: string },
  today: string,
): FinePeriod {
  if (sp.period === "custom" && isFineDate(sp.from) && isFineDate(sp.to)) {
    const [from, to] = sp.from <= sp.to ? [sp.from, sp.to] : [sp.to, sp.from];
    return { preset: "custom", from, to };
  }
  if (sp.period === "year") return { preset: "year", from: `${today.slice(0, 4)}-01-01`, to: today };
  return { preset: "months12", from: monthsBack(today, 12), to: today };
}
