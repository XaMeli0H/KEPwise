// src/lib/tourenplanung/courier-month-file.ts — месячный лист курьеров FLEX как файл.
//
// Файл фирма каждый месяц отправляет заказчику, поэтому подписи немецкие во всех
// локациях, а здоровье наружу не идёт: любая причина отсутствия, кроме отпуска и
// «за свой счёт», пишется как «abwesend» (спек 2026-10-11-flex-courier-day-plan,
// § 6.4). Чистая логика и сборка Excel; PDF — в courier-month-pdf.tsx.
import ExcelJS from "exceljs";
import { isMonth, shiftMonth } from "@/lib/fleet-usage/calendar";
import { fileDate } from "@/lib/export/file-name";
import type { CourierState } from "./courier";
import type { CourierMonth } from "./courier-month";

/** Слова колонки «где был» файла: больничный здесь не отличим от прочего отсутствия. */
export function whereDe(s: CourierState): string {
  switch (s.kind) {
    case "drives":
      return `Tour ${s.tours.map((t) => t.tour_number).join(" + ")} (fährt)`;
    case "tour_help":
      return `Tour ${s.tour_number} (hilft)`;
    case "rides_with":
      return s.tours.length
        ? `Tour ${s.tours.map((t) => t.tour_number).join(" + ")} (fährt mit ${s.driver_name})`
        : `fährt mit ${s.driver_name}`;
    case "own_depot":
      return "Eigenes Depot";
    case "other_place":
      return s.label;
    case "frei":
      return "Frei";
    case "absent":
      if (s.absence.reason === "vacation") return "Urlaub";
      if (s.absence.reason === "unpaid") return "unbezahlt";
      return "abwesend";
    case "unassigned":
      return "—";
    case "outside":
      return "";
  }
}

/** Отчёт сдают за закрытый месяц: по умолчанию — прошлый. */
export function defaultReportMonth(today: string): string {
  return shiftMonth(today.slice(0, 7), -1);
}

/**
 * Месяц выгрузки из адреса: не месяц или позже следующего за «сегодня» (как на экране,
 * `resolveMonth`) — прошлый месяц, а не пустой файл за 2099 год.
 */
export function reportMonthOf(param: string | null | undefined, today: string): string {
  return isMonth(param) && param <= shiftMonth(today.slice(0, 7), 1) ? param : defaultReportMonth(today);
}

/**
 * Лист без единой заметки: пометки у клеток сняты, текст в `details` пуст, а строки, жившие
 * только ради заметки (пустой день), уходят вместе с ней. Обязателен для платформенного
 * аккаунта: его читатель уже без больничных, больничный день для расчёта — обычный, и
 * правило «заметки дней отсутствия не идут» к нему не применяется; «krank bis Fr» ушёл бы
 * в файл. Лишнее отрезать дешевле, чем потерять замок: заметок у провайдера нет вовсе.
 */
export function withoutNotes(sheet: CourierMonth): CourierMonth {
  const filled = new Set<string>(); // «имя|дата» клеток, у которых есть что показать без заметки
  for (const r of sheet.rows) for (const c of r.cells) if (c.kind !== "blank") filled.add(`${r.name}|${c.date}`);
  return {
    ...sheet,
    rows: sheet.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, note: false })) })),
    details: sheet.details.filter((d) => filled.has(`${d.name}|${d.date}`)).map((d) => ({ ...d, note: "" })),
  };
}

const MONTHS_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** «2026-10» → «Oktober 2026». */
export function monthTitleDe(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS_DE[m - 1]} ${y}`;
}

/** Знаки листа для файла. «K» нет: больничный наружу идёт как «A». Места месяца дописывает `sheet.legend`. */
export const LEGEND_DE: { code: string; label: string }[] = [
  { code: "1234", label: "fährt die Tour (Tournummer)" },
  { code: "1234+", label: "hilft auf der Tour / fährt mit dem Fahrer der Tour" },
  { code: "1234*", label: "mehrere Touren an einem Tag" },
  { code: "DEP", label: "Eigenes Depot" },
  { code: "U", label: "Urlaub" },
  { code: "UU", label: "unbezahlter Urlaub" },
  { code: "FR", label: "Frei" },
  { code: "A", label: "abwesend" },
  { code: "—", label: "nicht ausgefüllt" },
];

/** Таблица «курьеры × дни»: шапка с пустым углом и номерами дней, по строке на курьера. */
export function monthMatrix(sheet: CourierMonth): { header: string[]; rows: string[][] } {
  return {
    header: ["", ...sheet.days.map((d) => String(Number(d.date.slice(8, 10))))],
    rows: sheet.rows.map((r) => [r.name, ...r.cells.map((c) => c.code)]),
  };
}

/** Единая палитра файла: PDF берёт те же цвета. */
export const MONTH_COLORS = { grey: "E5E7EB", unfilled: "FFF3C4", head: "EEF2F7" };

export interface MonthFileInput {
  /** «Kuriere FLEX · Oktober 2026». */
  title: string;
  company: string;
  location: string;
  /** «11.10.2026 14:30» в поясе фирмы. */
  stand: string;
  sheet: CourierMonth;
  /** Пометка над таблицей (наблюдатель платформы: больничные закрыты). */
  note?: string;
}

const BORDER = { style: "thin" as const, color: { argb: "FFCBD5E1" } };
const fill = (rgb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb: `FF${rgb}` } });

/** Книга: лист «Monat» (таблица и легенда) и лист «Tage» (кто где был, словами). */
export async function buildCourierMonthWorkbook(input: MonthFileInput): Promise<ExcelJS.Buffer> {
  const { sheet } = input;
  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";

  const ws = wb.addWorksheet("Monat");
  const place = [input.company, input.location && input.location !== input.company ? input.location : ""].filter(Boolean).join(" · ");
  ws.addRow([`${input.title} · ${place}`]).font = { bold: true, size: 12 };
  ws.addRow([`Stand: ${input.stand}`]).font = { size: 9, color: { argb: "FF5B6478" } };
  if (input.note) ws.addRow([input.note]).font = { italic: true, size: 9 };
  ws.addRow([]);

  const { header, rows } = monthMatrix(sheet);
  const head = ws.addRow(header);
  head.font = { bold: true };
  const headRow = head.number;
  rows.forEach((values) => ws.addRow(values));

  const dayCol = (i: number) => i + 2; // колонка 1 — имена
  const border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
  for (let r = headRow; r <= headRow + rows.length; r++) {
    const row = ws.getRow(r);
    for (let i = 0; i < sheet.days.length; i++) {
      const cell = row.getCell(dayCol(i));
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = border;
      const kind = r === headRow ? null : sheet.rows[r - headRow - 1].cells[i].kind;
      if (kind === "unfilled") cell.fill = fill(MONTH_COLORS.unfilled);
      else if (!sheet.days[i].workday || kind === "blank") cell.fill = fill(MONTH_COLORS.grey);
      else if (r === headRow) cell.fill = fill(MONTH_COLORS.head);
    }
    row.getCell(1).border = border;
    if (r === headRow) row.getCell(1).fill = fill(MONTH_COLORS.head);
  }

  ws.addRow([]);
  ws.addRow(["Legende"]).font = { bold: true };
  for (const l of [...LEGEND_DE, ...sheet.legend]) {
    const row = ws.addRow([l.code, l.label]);
    row.getCell(1).alignment = { horizontal: "right" };
    row.getCell(1).font = { bold: true };
  }

  ws.getColumn(1).width = 26;
  for (let i = 0; i < sheet.days.length; i++) ws.getColumn(dayCol(i)).width = 5;
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: headRow }];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  const tage = wb.addWorksheet("Tage");
  tage.addRow(["Datum", "Kurier", "Einsatz", "Notiz"]).font = { bold: true };
  for (const d of sheet.details) tage.addRow([fileDate(d.date), d.name, d.where, d.note]);
  tage.columns = [{ width: 12 }, { width: 28 }, { width: 38 }, { width: 50 }];
  tage.views = [{ state: "frozen", ySplit: 1 }];

  return wb.xlsx.writeBuffer();
}
