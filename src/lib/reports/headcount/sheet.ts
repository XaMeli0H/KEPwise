// src/lib/reports/headcount/sheet.ts — лист «Personalbestand» как на бумаге клиента.
//
// Один лист, блоки по годам сверху вниз; шапка «Jahr/Monat · Jan…Dez · Durchschnitt».
// Строка года — заголовок блока, под ней десять строк, между блоками пустая строка.
// Под таблицей — примечания (только ненулевые) и подпись про KEP.
//
// Без словаря: переводчик приходит снаружи — модуль чистый и тестируется без messages.ts.
import type { Cell, SheetSpec } from "@/lib/export/workbook";
import type { PdfCell, PdfSheet } from "@/lib/export/pdf-table";
import { intlLocale } from "@/lib/i18n/datetime";
import { HEADCOUNT_ROWS, type HeadcountReport, type HeadcountRow } from "./model";

export const HEADCOUNT_ROW_KEYS: Record<HeadcountRow, string> = {
  total: "rptHcTotal",
  fullTime: "rptHcFullTime",
  partTime: "rptHcPartTime",
  kepFull: "rptHcKepFull",
  kepPart: "rptHcKepPart",
  interns: "rptHcInterns",
  officeFull: "rptHcOfficeFull",
  officePart: "rptHcOfficePart",
  miniJob: "rptHcMiniJob",
  managingDirector: "rptHcManagingDirector",
};

/** Строки-итоги выделяются жирным в PDF, как на листе. */
const BOLD_ROWS = new Set<HeadcountRow>(["total", "fullTime", "partTime"]);

export type HeadcountLabels = {
  t: (key: string) => string;
  tf: (key: string, vars: Record<string, string | number>) => string;
  locale: string;
};

/** «Jan»…«Dez» в языке документа. */
export function monthNames(locale: string): string[] {
  const f = new Intl.DateTimeFormat(intlLocale(locale), { month: "short", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, m) => f.format(new Date(Date.UTC(2024, m, 15))).replace(/\.$/, ""));
}

/** Примечания под таблицей — переведённые строки, только ненулевые. */
/**
 * `locations` — «Все локации» (/qa 08.10, R3): какие локации в файле. Это локации
 * человека с правом, а не обязательно вся фирма, — лист называет их строкой.
 */
type SheetOpts = { depot: boolean; locations?: string[] };

export function headcountNotes(report: HeadcountReport, labels: HeadcountLabels, opts: SheetOpts): string[] {
  const { notes } = report;
  const out: string[] = [labels.t("rptHcNoteKep"), labels.t("rptHcNoteMonthEnd")];
  if (opts.depot) out.push(labels.t("rptHcNoteDepot"));
  if (opts.locations?.length) out.push(labels.tf("allLocSheetLocations", { list: opts.locations.join(", ") }));
  if (notes.noStartDate > 0) out.push(labels.tf("rptHcNoteNoStart", { n: notes.noStartDate }));
  if (notes.importedDefaultDriver > 0) out.push(labels.tf("rptHcNoteDefaultDriver", { n: notes.importedDefaultDriver }));
  if (notes.unknownType > 0) out.push(labels.tf("rptHcNoteUnknownType", { n: notes.unknownType }));
  if (notes.managementWithoutGf > 0) out.push(labels.tf("rptHcNoteManagement", { n: notes.managementWithoutGf }));
  if (notes.positionChanges > 0) out.push(labels.tf("rptHcNotePositionChanges", { n: notes.positionChanges }));
  return out;
}

function headers(labels: HeadcountLabels): string[] {
  return [labels.t("rptHcYearMonth"), ...monthNames(labels.locale), labels.t("rptHcAverage")];
}

function body(report: HeadcountReport, labels: HeadcountLabels): { cells: Cell[][]; bold: boolean[] } {
  const cells: Cell[][] = [];
  const bold: boolean[] = [];
  const blank = (): Cell[] => Array.from({ length: 14 }, () => null);
  report.years.forEach((y, i) => {
    if (i > 0) {
      cells.push(blank());
      bold.push(false);
    }
    const head = blank();
    head[0] = String(y.year);
    cells.push(head);
    bold.push(true);
    for (const row of HEADCOUNT_ROWS) {
      cells.push([
        labels.t(HEADCOUNT_ROW_KEYS[row]),
        ...y.months.map((m): Cell => (m === null ? null : m === "x" ? "x" : m[row])),
        y.average ? y.average[row] : null,
      ]);
      bold.push(BOLD_ROWS.has(row));
    }
  });
  return { cells, bold };
}

/** Лист Excel: примечания — строками под таблицей после пустой строки. */
export function headcountSheet(
  report: HeadcountReport,
  labels: HeadcountLabels,
  opts: SheetOpts & { sheetName: string },
): SheetSpec {
  const { cells } = body(report, labels);
  const notes = headcountNotes(report, labels, opts);
  return {
    sheetName: opts.sheetName,
    headers: headers(labels),
    rows: [...cells, [null], ...notes.map((n): Cell[] => [n])],
  };
}

/** Тот же лист для PDF (альбомный A4): строки годов и итогов жирным, среднее — с двумя знаками. */
export function headcountPdfSheet(
  report: HeadcountReport,
  labels: HeadcountLabels,
  opts: SheetOpts & { sheetName: string },
): PdfSheet {
  const { cells, bold } = body(report, labels);
  const num = new Intl.NumberFormat(intlLocale(labels.locale), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows: PdfCell[][] = cells.map((r, i) =>
    r.map((c, col): PdfCell => {
      const text = typeof c === "number" && col === 13 ? num.format(c) : c === null || c === undefined ? "" : String(c);
      return bold[i] ? { text, bold: true } : text;
    }),
  );
  // Примечания — над таблицей, а не строками: длинная строка в первой колонке растянула
  // бы её на пол-листа (ширины колонок считаются по содержимому), и месяцы сжались бы.
  return {
    sheetName: opts.sheetName,
    headers: headers(labels),
    rows,
    note: headcountNotes(report, labels, opts).join("\n"),
  };
}
