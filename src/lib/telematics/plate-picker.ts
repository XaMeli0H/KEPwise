// Выбор госномера для трекера (27.09): чистая логика под `PlatePicker`.
// Сравнение — через `plateKey`, как у карты: регистр, пробелы и дефисы не
// важны («b-kw 12» находит «B-KW 1234»). Карта сшивает трекер с машиной ровно
// этим ключом, поэтому и подсказка, и пометка «нет в автопарке» решают им же.

import { plateKey } from "./map";

/** Сколько подсказок видно сразу; остальные — за «Ещё N». */
export const PLATE_CHIPS_VISIBLE = 8;

/** Один и тот же номер с точностью до регистра, пробелов и дефисов. */
export function samePlate(a: string | null | undefined, b: string | null | undefined): boolean {
  const k = plateKey(a);
  return k !== "" && k === plateKey(b);
}

/**
 * Подсказки под полем по введённому тексту. Пусто — все. Введённое совпало с
 * подсказкой целиком (номер выбран касанием) — снова все, выбранная первой:
 * иначе передумать можно было бы, только стерев поле. Иначе — совпадения:
 * сначала начинающиеся с введённого, потом содержащие его.
 */
export function matchPlates(plates: readonly string[], query: string): string[] {
  const q = plateKey(query);
  if (!q) return [...plates];
  const picked = plates.find((p) => plateKey(p) === q);
  if (picked !== undefined) return [picked, ...plates.filter((p) => p !== picked)];
  const prefix: string[] = [];
  const inner: string[] = [];
  for (const p of plates) {
    const k = plateKey(p);
    if (k.startsWith(q)) prefix.push(p);
    else if (k.includes(q)) inner.push(p);
  }
  return [...prefix, ...inner];
}

/**
 * Введённого номера нет среди машин фирмы — мягкая пометка, не запрет: трекер
 * могут поставить раньше, чем машину заведут в автопарк. Пустое поле — не повод.
 */
export function plateMissingFromFleet(fleetPlates: readonly string[], typed: string): boolean {
  const k = plateKey(typed);
  if (!k) return false;
  return !fleetPlates.some((p) => plateKey(p) === k);
}
