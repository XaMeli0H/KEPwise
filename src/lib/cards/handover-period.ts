// Период экрана «Передачи карт» (05.10): «Этот месяц», «Прошлый месяц» или свой отрезок.
// ЧИСТЫЙ модуль: «сегодня» приходит в поясе фирмы, даты — ISO-строки включительно.
import { daysInMonth, isIsoDate } from "@/lib/fuel-audit/period";

export type HandoverPreset = "this" | "prev" | "custom";
export type HandoverPeriod = { preset: HandoverPreset; from: string; to: string };

const pad = (n: number) => String(n).padStart(2, "0");

function monthOf(y: number, m: number): { from: string; to: string } {
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(daysInMonth(y, m))}` };
}

/**
 * Из адреса (`?p=this|prev|custom&from&to`) — период. Мусор — «Этот месяц»; свой отрезок
 * без обеих верных дат — тоже он, а перевёрнутые даты меняем местами: человек выбрал
 * отрезок, а не опечатку в порядке полей.
 */
export function parseHandoverPeriod(
  q: { p?: string | null; from?: string | null; to?: string | null },
  today: string,
): HandoverPeriod {
  const [y, m] = today.split("-").map(Number);
  if (q.p === "prev") {
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    return { preset: "prev", ...monthOf(py, pm) };
  }
  if (q.p === "custom" && q.from && q.to && isIsoDate(q.from) && isIsoDate(q.to)) {
    const [from, to] = q.from <= q.to ? [q.from, q.to] : [q.to, q.from];
    return { preset: "custom", from, to };
  }
  return { preset: "this", ...monthOf(y, m) };
}

/** Адрес экрана для периода — для чипов и формы своего отрезка. */
export function handoverPeriodHref(base: string, p: HandoverPeriod): string {
  if (p.preset === "this") return base;
  if (p.preset === "prev") return `${base}?p=prev`;
  return `${base}?p=custom&from=${p.from}&to=${p.to}`;
}

/** Адрес выгрузки того же периода: маршрут понимает свой отрезок (`periodFromSearch`). */
export function handoverExportHref(p: HandoverPeriod, format: "xlsx" | "pdf", locale: string): string {
  const q = new URLSearchParams({ preset: "custom", anchor: p.from, from: p.from, to: p.to, format, locale });
  return `/api/fuel/cards/export?${q}`;
}
