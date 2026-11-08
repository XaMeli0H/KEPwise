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
import { weekday } from "./week";

/** Слова колонки «где был» файла: больничный здесь не отличим от прочего отсутствия. */
export function whereDe(s: CourierState): string {
  switch (s.kind) {
    case "drives":
      return `Tour ${s.tours.map((t) => t.tour_number).join(" + ")} (fährt)`;
    case "tour_help":
      return `Tour ${s.tour_number} (Unterstützung)`;
    case "rides_with":
      return s.tours.length
        ? `Tour ${s.tours.map((t) => t.tour_number).join(" + ")} (fährt mit ${s.driver_name})`
        : `fährt mit ${s.driver_name}`;
    case "own_depot":
      return "Heimdepot";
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

// `withoutNotes` живёт рядом с `buildCourierMonth` (экран не тянет ExcelJS); здесь — для маршрута выгрузки.
export { withoutNotes } from "./courier-month";

/**
 * Кому файл идёт без заметок и без названий мест, вписанных руками (`withoutNotes`):
 *   • платформенному аккаунту — всегда (больничные от него скрыты, заметка их выдала бы);
 *   • тому, кого читает сервисный ключ: это человек только с правом «Отчёты», без
 *     `scheduling`. Политика таблицы заметок ему не показала бы — ключ её обходит, и файл
 *     не должен отдавать больше, чем дал бы экран.
 * Одно условие на весь маршрут: посчитанное в двух местах, оно разойдётся.
 */
export function exportHidesNotes(opts: { platform: boolean; reader: "user" | "service" }): boolean {
  return opts.platform || opts.reader === "service";
}

/**
 * Какие пометки файл несёт над таблицей — чтобы урезанный файл не выглядел полным:
 *   • `sick` — платформенному аккаунту: больничных в файле нет;
 *   • `noNotes` — тому, кого читает сервисный ключ (право «Отчёты» без `scheduling`): заметок
 *     нет, вписанные места подписаны «anderer Ort», полный файл выгрузит тот, у кого право на
 *     план. Бухгалтер и диспетчер получают за один месяц разные файлы — этот должен сказать
 *     о себе сам.
 * Оба условия сразу — обе строки. Человеку с правом на план — ни одной.
 */
export function exportFileNotes(opts: { platform: boolean; reader: "user" | "service" }): ("sick" | "noNotes")[] {
  return [...(opts.platform ? (["sick"] as const) : []), ...(opts.reader === "service" ? (["noNotes"] as const) : [])];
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
  { code: "1234+", label: "Unterstützung / fährt mit dem Fahrer der Tour" },
  { code: "1234*", label: "mehrere Touren an einem Tag" },
  { code: "HD", label: "Heimdepot" },
  { code: "U", label: "Urlaub" },
  { code: "UU", label: "unbezahlter Urlaub" },
  { code: "EZ", label: "Elternzeit" },
  { code: "FR", label: "Frei" },
  { code: "A", label: "abwesend" },
  { code: "—", label: "nicht ausgefüllt" },
];

/** Серое в таблице: нерабочая колонка, день вне работы в фирме и день до начала учёта выглядят одинаково. */
export const LEGEND_GREY_DE = "kein Arbeitstag / nicht im Betrieb / vor Beginn der Erfassung";
/** Вместо строк таблицы, когда в месяце нет ни одного курьера. */
export const NO_COURIERS_DE = "Keine FLEX-Kuriere in diesem Monat.";
/** Дни недели шапки — Excel и PDF. Индекс — `weekday()`: 0 — воскресенье. */
export const WEEKDAYS_DE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

/**
 * Строка под «Stand»: с какого дня ведётся учёт. Нужна, когда месяц начинается раньше учёта —
 * серые дни до него иначе читаются как «курьер не работал»; учёт не начат — так и сказано.
 * Месяц целиком после начала учёта — строки нет (null): объяснять нечего.
 */
export function trackingLineDe(sheet: CourierMonth): string | null {
  if (sheet.trackingFrom === null) return "Noch nichts erfasst";
  const first = sheet.days[0]?.date;
  return first !== undefined && sheet.trackingFrom > first ? `Erfasst seit ${fileDate(sheet.trackingFrom)}` : null;
}

/**
 * Таблица «курьеры × дни»: шапка с пустым углом и номерами дней, под ней — дни недели
 * (как в PDF), по строке на курьера.
 */
export function monthMatrix(sheet: CourierMonth): { header: string[]; weekdays: string[]; rows: string[][] } {
  return {
    header: ["", ...sheet.days.map((d) => String(Number(d.date.slice(8, 10))))],
    weekdays: ["", ...sheet.days.map((d) => WEEKDAYS_DE[weekday(d.date)])],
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
  /** Пометки над таблицей, по строке на каждую (`exportFileNotes`): больничные закрыты, файл без заметок. */
  notes?: string[];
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
  const small = { size: 9, color: { argb: "FF5B6478" } };
  ws.addRow([`Stand: ${input.stand}`]).font = small;
  const tracking = trackingLineDe(sheet);
  if (tracking) ws.addRow([tracking]).font = small;
  for (const note of input.notes ?? []) ws.addRow([note]).font = { italic: true, size: 9 };
  ws.addRow([]);

  const { header, weekdays, rows } = monthMatrix(sheet);
  const head = ws.addRow(header);
  head.font = { bold: true };
  const headRow = head.number;
  // Дни недели — второй строкой шапки, как в PDF: «12» без «Mo» в файле заказчику ничего не говорит.
  const wdRow = ws.addRow(weekdays);
  wdRow.font = small;
  const firstRow = wdRow.number + 1; // первая строка курьера
  rows.forEach((values) => ws.addRow(values));

  const dayCol = (i: number) => i + 2; // колонка 1 — имена
  const border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
  for (let r = headRow; r < firstRow + rows.length; r++) {
    const row = ws.getRow(r);
    const inHead = r < firstRow;
    for (let i = 0; i < sheet.days.length; i++) {
      const cell = row.getCell(dayCol(i));
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = border;
      const kind = inHead ? null : sheet.rows[r - firstRow].cells[i].kind;
      if (kind === "unfilled") cell.fill = fill(MONTH_COLORS.unfilled);
      else if (!sheet.days[i].workday || kind === "blank") cell.fill = fill(MONTH_COLORS.grey);
      else if (inHead) cell.fill = fill(MONTH_COLORS.head);
    }
    row.getCell(1).border = border;
    if (inHead) row.getCell(1).fill = fill(MONTH_COLORS.head);
  }
  // Курьеров в месяце нет — строка-объяснение, а не таблица из одной шапки (как недельная выгрузка).
  if (!rows.length) ws.addRow([NO_COURIERS_DE]).font = { italic: true };

  ws.addRow([]);
  ws.addRow(["Legende"]).font = { bold: true };
  for (const l of [...LEGEND_DE, ...sheet.legend]) {
    const row = ws.addRow([l.code, l.label]);
    row.getCell(1).alignment = { horizontal: "right" };
    row.getCell(1).font = { bold: true };
  }
  // Серое объясняет образец цвета: кода у такой клетки нет.
  const grey = ws.addRow(["", LEGEND_GREY_DE]);
  grey.getCell(1).fill = fill(MONTH_COLORS.grey);
  grey.getCell(1).border = border;

  ws.getColumn(1).width = 26;
  for (let i = 0; i < sheet.days.length; i++) ws.getColumn(dayCol(i)).width = 5;
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: wdRow.number }];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  const tage = wb.addWorksheet("Tage");
  tage.addRow(["Datum", "Kurier", "Einsatz", "Notiz"]).font = { bold: true };
  for (const d of sheet.details) tage.addRow([fileDate(d.date), d.name, d.where, d.note]);
  tage.columns = [{ width: 12 }, { width: 28 }, { width: 38 }, { width: 50 }];
  tage.views = [{ state: "frozen", ySplit: 1 }];

  return wb.xlsx.writeBuffer();
}
