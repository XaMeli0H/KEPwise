// Текст наклеек «Инвентаря»: общие правила для листа A4 (label-sheet-pdf.tsx) и ленты
// P-touch (tape-layout.ts). Номер на наклейке не урезаем никогда — только уменьшаем или
// переносим; название режем по слову. Чистый модуль, без PDF.

/** Коротко: длинное название режем на границе слова, а не посреди слога. */
export function shortName(name: string, max: number): string {
  const clean = name.replace(/\s+/g, " ").trim();
  const points = Array.from(clean);
  if (points.length <= max) return clean;
  const cut = points.slice(0, max - 1).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Ширина знака жирного Noto Sans, в долях кегля (≈ 0,62 em). */
export const NUMBER_CHAR_EM = 0.62;

/** Размер шрифта номера: крупно, но так, чтобы длинный собственный номер не вылез за край. */
export function numberFontSize(number: string, availableWidth: number, base: number): number {
  const len = Math.max(1, Array.from(number).length);
  return Math.max(6, Math.min(base, availableWidth / (len * NUMBER_CHAR_EM)));
}

/**
 * Номер в две строки: перенос после «-», «/», «.» или «_» поближе к середине (жёстко
 * пополам, если знаков нет). Склейка строк всегда даёт исходный номер.
 */
export function splitNumber(number: string): [string, string] {
  const chars = Array.from(number);
  const mid = chars.length / 2;
  let best = -1;
  chars.forEach((c, i) => {
    if (i < chars.length - 1 && "-/._".includes(c) && (best < 0 || Math.abs(i + 1 - mid) < Math.abs(best + 1 - mid))) best = i;
  });
  const at = best >= 0 ? best + 1 : Math.ceil(mid);
  return [chars.slice(0, at).join(""), chars.slice(at).join("")];
}

/**
 * Номер в одну строку, если он читается не мельче 8 pt; иначе — в две (`splitNumber`).
 * Собственный номер вроде «BÜRO-ABTEILUNG-2024-0042» иначе вылез бы за край наклейки
 * или стал бы нечитаемо мелким, а урезать номер на наклейке нельзя.
 */
export function numberLines(number: string, availableWidth: number): string[] {
  if (numberFontSize(number, availableWidth, 15) >= 8 || Array.from(number).length < 4) return [number];
  return splitNumber(number);
}
