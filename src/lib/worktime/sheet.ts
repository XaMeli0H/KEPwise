// src/lib/worktime/sheet.ts — содержимое xlsx «Рабочего времени» (Task 12): месяц
// (два листа) и журнал сотрудника для Zoll. Чистый модуль: файл собирает маршрут
// /api/reports/worktime, здесь только строки и заголовки.
//
// Заголовки и тексты — ПО-НЕМЕЦКИ при любой локали интерфейса: файл уходит в
// бухгалтерию и к проверяющим, а не человеку за экраном (решение спека § 6.6).
//
// Решения по клеткам:
//   • Маска провайдера (`X`) выгружается пустой клеткой: суть скрыта, а «X» в файле
//     читался бы как код отсутствия. Деньги при маске — пусто.
//   • «Mindestlohn-Minimum €» — число (евро), чтобы по колонке можно было считать.
//     Минимум посчитан не целиком (есть оплачиваемое отсутствие, а часов по договору
//     нет) — клетка текстом «≥ 1234,50»: честнее числа, которое занижено; сумма по
//     такой клетке в Excel не пойдёт — это сознательно.
import { t, tFormat } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { boardColumns, minimumCents, minimumPartial, verdictSay } from "./board";
import { formatIsoDate } from "./finding-text";
import { describeEvent, kindKey, type Tr } from "./journal-view";
import { absenceMinutes } from "./model";
import { formatMinutes } from "./parse";
import type { DayRecord } from "./model";
import type { EmployeeRowView, JournalEntry, WorktimeMonthView } from "./view";

export type SheetCell = string | number;
export interface SheetData {
  headers: string[];
  rows: SheetCell[][];
}

const DE = "de";
const tr: Tr = (key, params) => (params ? tFormat(DE, key, params) : t(DE, key));

/** «2026-02-01» → «01.02». */
const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
/** «2026-02-01» → «01.02.2026». */
const ddmmyyyy = (iso: string | null) => (iso ? formatIsoDate(iso, DE) : "");

/** Код дня для файла: маска (`X`) — пусто. */
const code = (c: string | null) => (c && c !== "X" ? c : "");

/** Клетка дня обзора: часы, иначе код; маска и пустой день — пусто. */
function overviewCell(row: EmployeeRowView, date: string): string {
  const d = row.days[date];
  if (!d) return "";
  if (d.minutes !== null && d.minutes > 0) return formatMinutes(d.minutes);
  return code(d.code);
}

function minimumCell(row: EmployeeRowView): SheetCell {
  const cents = minimumCents(row.money);
  if (cents === null) return "";
  const euro = (cents / 100).toFixed(2);
  return minimumPartial(row) ? `≥ ${euro.replace(".", ",")}` : Number(euro);
}

function resultCell(row: EmployeeRowView): string {
  // Без записей и без оплачиваемого отсутствия вердикт («нет результата: …») только путает:
  // пишем прямо. Отпускник весь месяц (виртуальные K/U) — «с записями», у него вердикт.
  if (row.status === "no_records") return "Keine Einträge";
  const say = verdictSay(row.money, DE);
  return say.params ? tFormat(DE, say.key, say.params) : t(DE, say.key);
}

/** Оплачиваемое отсутствие дня (как в итоге строки): пусто, если нет или не посчитать. */
function dayAbsence(d: DayRecord, row: EmployeeRowView): string {
  const a = absenceMinutes(d, row.dailyContractMinutes);
  return a !== null && a > 0 ? formatMinutes(a) : "";
}

/** Месяц: «Übersicht» (человек × день) и «Tage» (по строке на каждый день: часы, код, отсутствие, источник). */
export function buildWorktimeSheets(view: WorktimeMonthView): { overview: SheetData; days: SheetData } {
  const columns = boardColumns(view.month, view.calendar).map((c) => c.day);

  const overview: SheetData = {
    headers: ["Pers.-Nr.", "Name", ...columns.map(ddmm), "Stunden", "Abwesenheit", t(DE, "wtSheetPaidHours"), "Mindestlohn-Minimum €", "Ergebnis"],
    rows: view.rows.map((r) => [
      r.code ?? "",
      r.name,
      ...columns.map((d) => overviewCell(r, d)),
      formatMinutes(r.workedMinutes),
      r.absenceMinutes === null ? "" : formatMinutes(r.absenceMinutes),
      r.absenceMinutes === null ? "" : formatMinutes(r.workedMinutes + r.absenceMinutes),
      minimumCell(r),
      resultCell(r),
    ]),
  };

  const days: SheetData = {
    headers: ["Pers.-Nr.", "Name", "Datum", "Stunden", "Code", "Abwesenheit", "Quelle"],
    rows: view.rows.flatMap((r) =>
      Object.values(r.days)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((d): SheetCell[] => [
          r.code ?? "",
          r.name,
          ddmmyyyy(d.date),
          d.minutes !== null && d.minutes > 0 ? formatMinutes(d.minutes) : "",
          code(d.code),
          dayAbsence(d, r),
          d.source === "kepwise" ? t(DE, "wtFromKepwise") : "",
        ]),
    ),
  };

  return { overview, days };
}

/**
 * Журнал сотрудника за месяц для Zoll: по строке на изменённое поле (у дня — одна
 * строка на событие). Порядок — как пришёл из базы (старые сверху). `Zeitpunkt` — в
 * часовом поясе фирмы.
 */
export function buildJournalSheet(events: readonly JournalEntry[], opts: { timezone?: string | null } = {}): SheetData {
  const rows: SheetCell[][] = [];
  for (const e of events) {
    const when = formatDateTime(e.createdAt, opts.timezone, DE);
    const kind = t(DE, kindKey(e.kind, e.source));
    const lines = describeEvent(e, tr, DE);
    // Событие без описания (неизвестный вид) всё равно остаётся в журнале одной строкой.
    const shown = lines.length ? lines : [{ label: "", before: "", after: "", hidden: false }];
    for (const l of shown) {
      // У дня подпись — сама дата (она в колонке Datum); у полей — название поля.
      const dayLine = e.workDate !== null && l.label === `${e.workDate.slice(8, 10)}.${e.workDate.slice(5, 7)}.`;
      rows.push([
        when,
        ddmmyyyy(e.workDate),
        l.label && !dayLine ? `${kind}: ${l.label}` : kind,
        l.before,
        l.after,
        e.actorName || t(DE, "wtJournalSystem"),
        e.reason ?? "",
      ]);
    }
  }
  return { headers: ["Zeitpunkt", "Datum", "Änderung", "vorher", "nachher", "durch", "Grund"], rows };
}
