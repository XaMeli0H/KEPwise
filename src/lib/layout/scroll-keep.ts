// src/lib/layout/scroll-keep.ts — ключ и решения «вернуть прокрутку» для длинных списков.
//
// Чистая часть сторожа прокрутки (components/layout/scroll-keeper.tsx). Зачем он нужен
// (спек 2026-10-06, B4): аудит топлива стримится, и браузерный «назад» с карточки заправки
// или карты показывал список с верха — человек, разбиравший двадцатую находку, листал заново.

const PREFIX = "kw-scroll:";

/**
 * Ключ места в sessionStorage — по адресу страницы ВМЕСТЕ с фильтрами: у вкладки «Открытые» и
 * у «Объяснено» своя прокрутка, и возврат на одну не должен листать другую. Порядок параметров
 * не важен (`?tab=x&preset=y` и `?preset=y&tab=x` — один список), пустые не считаются.
 */
export function scrollStorageKey(pathname: string, search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const pairs = [...params.entries()].filter(([, v]) => v !== "").sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  const query = new URLSearchParams(pairs).toString();
  return `${PREFIX}${pathname}${query ? `?${query}` : ""}`;
}

/** Сохранённое значение → пиксели. Мусор, ноль и отрицательное — «восстанавливать нечего». */
export function parseSavedScroll(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * Дошли ли до сохранённого места. Страница догружается частями, и пока список короче
 * сохранённой высоты, браузер упирает прокрутку в низ — тогда пробуем ещё кадр. Пара
 * пикселей допуска: дробные масштабы экрана округляют scrollTop.
 */
export function scrollReached(current: number, target: number): boolean {
  return Math.abs(current - target) <= 2;
}
