// src/lib/export/csv.ts — те же листы, что уходят в .xlsx, но текстом.
//
// Зачем второй формат: файл уходит внешнему счетоводу, и его программа не всегда
// открывает .xlsx — зато CSV читает любая, включая старые бухгалтерские.
//
// Разделитель — точка с запятой, а не запятая: в европейских числах запятая стоит
// внутри самого числа («63,1»), и файл с запятой-разделителем разъезжается на
// первом же литраже. По той же причине числа форматирует вызывающий (`num`) в
// ЯЗЫКЕ ДОКУМЕНТА, а не в языке сервера.
//
// Многолистовой отчёт в CSV укладывается секциями: имя листа отдельной строкой,
// пустая строка между секциями. Иначе два листа пришлось бы отдавать двумя
// файлами, и «Итоги» терялись бы по дороге.
import type { Cell, SheetSpec } from "./workbook";
import { contentDisposition } from "./file-name";

const SEP = ";";
const NEWLINE = "\r\n";
/** Excel и LibreOffice без BOM читают UTF-8 как cp1252: «Müller» становится «MÃ¼ller». */
const BOM = "﻿";

/**
 * Ячейка в кавычках, если внутри есть разделитель, кавычка или перенос строки.
 *
 * Текст, начинающийся с `=`, `+`, `-` или `@`, получает апостроф: Excel считает
 * такую ячейку ФОРМУЛОЙ и выполняет её при открытии. В наших файлах туда попадают
 * причина аннулирования и заметка разбора — то есть текст, который человек ввёл
 * руками. Числа это не трогает: они приходят уже строкой из `num`.
 */
function cell(value: Cell, num: (n: number) => string): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "number" ? num(value) : String(value);
  const safe = typeof value === "string" && /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildCsv(
  opts: SheetSpec | { sheets: SheetSpec[] },
  num: (n: number) => string = (n) => String(n),
): string {
  const sheets = "sheets" in opts ? opts.sheets : [opts];
  const blocks = sheets.map((sheet) => {
    const lines = [
      // Имя листа строкой: в одном файле их несколько, и без подписи «Итоги»
      // читались бы как продолжение «Заправок».
      cell(sheet.sheetName, num),
      sheet.headers.map((h) => cell(h, num)).join(SEP),
      ...sheet.rows.map((row) => row.map((c) => cell(c, num)).join(SEP)),
    ];
    return lines.join(NEWLINE);
  });
  return BOM + blocks.join(NEWLINE + NEWLINE) + NEWLINE;
}

export function csvResponse(text: string, filename: string): Response {
  return new Response(text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      // Имя — через помощник: UTF-8 в filename*, ASCII-замена в filename (П14).
      "Content-Disposition": contentDisposition(filename),
      // Как и у .xlsx: данные фирмы не кэшируются, а повторное скачивание обязано
      // дойти до сервера — иначе оно не попадёт в журнал выгрузок (HGB).
      "Cache-Control": "private, no-store",
    },
  });
}
