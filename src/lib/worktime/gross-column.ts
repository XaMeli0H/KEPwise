// src/lib/worktime/gross-column.ts — колонка «Брутто» на доске месяца (спек § 3.9).
// Чистые функции, без React и I/O.
//
// Вставка столбца из Excel идёт по порядку строк таблицы (с учётом фильтра), а не по
// именам: бухгалтер копирует столбец сумм рядом со списком, который видит.
import { parseAmountCents } from "./money";

export interface SpreadResult {
  rows: { employeeId: string; cents: number }[];
  /** Номера строк текста (с 0) с нечитаемой суммой — запись блокируется до исправления. */
  bad: number[];
  /** Суммы, которым не хватило сотрудников ниже, — не пишутся. */
  overflow: number;
}

/** Вставка столбца: строки текста → суммы по порядку видимых строк начиная с startIndex. */
export function spreadGross(text: string, rowIds: readonly string[], startIndex: number): SpreadResult {
  // Excel заканчивает копию переводом строки — он не значит «ещё один пропуск».
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  const rows: SpreadResult["rows"] = [];
  const bad: number[] = [];
  let overflow = 0;
  lines.forEach((line, i) => {
    const raw = line.trim();
    // Пустая строка — сотрудник пропускается, порядок Excel сохраняется.
    if (raw === "") return;
    const at = startIndex + i;
    if (at >= rowIds.length) {
      overflow++;
      return;
    }
    const cents = parseAmountCents(raw);
    if (cents === null) bad.push(i);
    else rows.push({ employeeId: rowIds[at], cents });
  });
  return { rows, bad, overflow };
}

/** Центы → «2502,00» для поля ввода: без знака валюты и разрядов, так его читает parseAmountCents. */
export function grossInputText(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}

/** Текст ячейки → центы; пусто — null («не внесено»); нечитаемое — undefined. */
export function parseGrossInput(raw: string): number | null | undefined {
  const s = raw.trim();
  if (s === "") return null;
  return parseAmountCents(s) ?? undefined;
}
