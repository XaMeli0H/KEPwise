// src/lib/fleet-usage/sheet.ts — лист выгрузки «Использование машин» как на бумаге
// клиента: Nr · Kennzeichen · дни (dd.mm) · Total E/W/S; внизу строка «Total» —
// машин в E за день и сумма долей; шапка «Dezember 2025 – 19 Werktage»;
// примечания под таблицей. Чистая функция: маршрут лишь кладёт строки в Excel/PDF.
import type { MonthDay } from "./calendar";
import type { UsageGrid } from "./grid";
import { USAGE_CODES } from "./grid";

export type SheetCell = string | number | null;

export interface UsageSheet {
  /** «Dezember 2025 – 19 Werktage». */
  title: string;
  headers: string[];
  rows: SheetCell[][];
  /** Индекс итоговой строки в rows. */
  totalRow: number;
  /** Первая колонка долей (E) — для формата чисел. */
  shareCol: number;
  notes: string[];
  /** Индексы колонок F/B — серые. */
  offColumns: number[];
}

export interface SheetInput {
  calendar: readonly MonthDay[];
  grid: UsageGrid;
  title: string;
  totalLabel: string;
  plateLabel: string;
  notes: string[];
}

const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildUsageSheet(input: SheetInput): UsageSheet {
  const dayHeaders = input.calendar.map((d) => (d.kind === "work" ? ddmm(d.day) : `${d.kind} ${ddmm(d.day)}`));
  const headers = ["Nr", input.plateLabel, ...dayHeaders, ...USAGE_CODES.map((c) => `Total ${c}`)];
  const shareCol = 2 + input.calendar.length;
  const rows: SheetCell[][] = input.grid.rows.map((r, i) => [
    i + 1,
    r.vehicle.plate || `#${r.vehicle.fleetNumber}`,
    ...r.cells.map((c) => (c.code ? `${c.code}${c.source === "plan" ? "*" : ""}` : null)),
    ...USAGE_CODES.map((k) => (r.counted ? round2(r.shares[k]) : null)),
  ]);
  const totalRow = rows.length;
  rows.push([
    null,
    input.totalLabel,
    ...input.grid.eByDay.map((n, i) => (input.calendar[i].kind === "work" ? n : null)),
    // Ни одного посчитанного дня (будущий месяц, первое число) — итог пуст, как и
    // доли машин: «0,00» читалось бы как «машины стояли».
    ...USAGE_CODES.map((k) => (input.grid.counted ? input.grid.totals[k] : null)),
  ]);
  const offColumns = input.calendar.flatMap((d, i) => (d.kind === "work" ? [] : [2 + i]));
  return { title: input.title, headers, rows, totalRow, shareCol, notes: input.notes, offColumns };
}

export type UsageNote = { key: string; params?: Record<string, string> };

/**
 * Примечания под таблицей — одни на экране и в файле, только когда к месту:
 * E по плану туров (водитель по закреплению на тот день; у машин без журнала —
 * сегодняшний), сегодня «vorläufig», KEPgeo не ответил, нет земли (праздники не
 * учтены), машины «с даты заведения», месяц раньше плана туров, у фирмы несколько
 * локаций (лист — по одной, решение 6).
 */
export function usageNotes(input: {
  anyPlanE: boolean;
  kepgeo: "ok" | "off" | "unavailable";
  federalStateMissing: boolean;
  anyFromCreated: boolean;
  planSinceNote: string | null;
  /** У фирмы больше одной локации: лист — только эта, по текущей локации машины. */
  multiDepot: boolean;
  /** Машин, у которых E по плану взят от сегодняшнего водителя (журнала закреплений нет). */
  planDriverFallback?: number;
  /** Машин «с даты заведения», которых на листе нет — заведены позже месяца. */
  hiddenFromCreated?: number;
  /** Сегодняшний день на листе — ячейка «vorläufig». */
  todayInMonth?: boolean;
  /** Строк на листе нет — причина уже названа пустым текстом. */
  empty?: boolean;
}): UsageNote[] {
  const out: UsageNote[] = [];
  if (input.anyPlanE) out.push({ key: "fuNotePlan" });
  if (input.anyPlanE && input.planDriverFallback) {
    out.push({ key: "fuNotePlanDriverFallback", params: { n: String(input.planDriverFallback) } });
  }
  if (input.todayInMonth && !input.empty) out.push({ key: "fuNoteTodayProvisional" });
  if (input.kepgeo === "unavailable") out.push({ key: "fuNoteKepgeoUnavailable" });
  if (input.federalStateMissing) out.push({ key: "fuNoteNoState" });
  if (input.anyFromCreated || (input.hiddenFromCreated && !input.empty)) out.push({ key: "fuNoteFromCreated" });
  if (input.planSinceNote) {
    const d = input.planSinceNote;
    out.push({ key: "fuNotePlanSince", params: { date: `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` } });
  }
  if (input.multiDepot) out.push({ key: "fuNoteDepot" });
  return out;
}

/**
 * Пустой лист — с причиной. Машины в фирме есть, но все «с даты заведения» позже
 * месяца (импортированный парк без «в парке с»): «машин пока нет» было бы неправдой,
 * человек должен знать, что поправить. Одна строка и на экране, и в файле.
 */
export function usageEmptyNote(hiddenFromCreated: number): UsageNote {
  return hiddenFromCreated > 0
    ? { key: "fuEmptyFromCreated", params: { n: String(hiddenFromCreated) } }
    : { key: "fuEmpty" };
}
