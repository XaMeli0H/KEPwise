// src/lib/tourenplanung/courier-month.ts — таблица «курьеры × дни» за месяц.
//
// Чистая логика без I/O (спек 2026-10-11-flex-courier-day-plan, § 6.3–6.4).
// На входе дни курьеров из `courierDays`, на выходе то, что рисуют экран, PDF и
// Excel: клетки с кодами, легенда мест, счётчик «не заполнено» и список «по дням».
import type { CourierDay, CourierState } from "./courier";

export type MonthCellKind = "drives" | "help" | "place" | "own" | "U" | "UU" | "FR" | "K" | "A" | "unfilled" | "blank";
export interface MonthCell { date: string; kind: MonthCellKind; code: string; note: boolean }
export interface MonthRow { employee_id: string; name: string; cells: MonthCell[]; unfilled: number }
export interface CourierMonth {
  days: { date: string; workday: boolean }[];
  rows: MonthRow[];
  /** Только сокращения мест этого месяца: код → полное название. */
  legend: { code: string; label: string }[];
  unfilled: number;
  trackingFrom: string | null;
  /** Лист «по дням» и список заметок экрана: по дате, затем по имени. */
  details: { date: string; name: string; where: string; note: string }[];
}

/** Знак «не заполнено» в клетке. */
const UNFILLED = "—";
/** Свои коды листа: сокращение места не должно с ними совпасть. */
const RESERVED = ["DEP", "U", "UU", "FR", "K", "A"];
/** Ведущее слово, которое сокращению не помогает: «Depot Köln» — это «Köln». */
const LEADING_WORD = /^(?:depot|депо|standort)(?:[\s\-–:,.]+|$)/iu;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Сокращения мест: первые 3 буквы-цифры названия без ведущего «Depot» / «Депо» /
 * «Standort», в верхнем регистре. Занятый код (в том числе `DEP` своего депо) —
 * первые 2 знака и цифра 2, 3, … Названия берутся по алфавиту, поэтому
 * результат не зависит от порядка на входе.
 */
export function placeCodes(labels: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set(RESERVED);
  for (const label of [...new Set(labels)].sort((a, b) => compare(a.toLowerCase(), b.toLowerCase()) || compare(a, b))) {
    const rest = label.trim().replace(LEADING_WORD, "");
    // От названия остались одни слова-пустышки («Depot») — берём его как есть, цифра разведёт с DEP.
    const chars = Array.from(rest || label.trim()).filter((c) => /[\p{L}\p{N}]/u.test(c));
    let base = Array.from((chars.join("") || "ORT").toUpperCase()).slice(0, 3).join("");
    // Одни цифры в файле не отличить от номера тура: «Depot 12» → «O12» (Ort).
    if (/^\p{N}+$/u.test(base)) base = Array.from(`O${base}`).slice(0, 3).join("");
    let code = base;
    for (let n = 2; taken.has(code); n++) code = `${Array.from(base).slice(0, 2).join("")}${n}`;
    taken.add(code);
    out.set(label, code);
  }
  return out;
}

/** Номер первого тура клетки; у «едет с» водитель может не вести тура — тогда только «+». */
const firstTour = (tours: { tour_number: string }[]) => tours[0]?.tour_number ?? "";

function cellOf(
  state: CourierState,
  codes: ReadonlyMap<string, string>,
  external: boolean,
  unfilled: boolean,
): { kind: MonthCellKind; code: string } {
  switch (state.kind) {
    case "drives":
      return { kind: "drives", code: state.tours.length > 1 ? `${firstTour(state.tours)}*` : firstTour(state.tours) };
    case "tour_help":
      return { kind: "help", code: `${state.tour_number}+` };
    case "rides_with":
      return { kind: "help", code: `${firstTour(state.tours)}+` };
    case "own_depot":
      return { kind: "own", code: "DEP" };
    case "other_place":
      return { kind: "place", code: codes.get(state.label) ?? "" };
    case "frei":
      return { kind: "FR", code: "FR" };
    case "absent": {
      const r = state.absence.reason;
      if (r === "vacation") return { kind: "U", code: "U" };
      if (r === "unpaid") return { kind: "UU", code: "UU" };
      if (r === "sick" && !external) return { kind: "K", code: "K" };
      return { kind: "A", code: "A" };
    }
    case "unassigned":
      return unfilled ? { kind: "unfilled", code: UNFILLED } : { kind: "blank", code: "" };
    case "outside":
      return { kind: "blank", code: "" };
  }
}

export function buildCourierMonth(days: CourierDay[], opts: {
  dates: string[]; workdays: ReadonlySet<string>; today: string;
  trackingFrom: string | null;
  /** Файл наружу: K → A, заметки дней отсутствия не идут. */
  external: boolean;
  /** Слова для колонки «где был» (экран — по локали, файл — немецкие). */
  where: (s: CourierState) => string;
}): CourierMonth {
  const { dates, workdays, today, trackingFrom, external, where } = opts;
  const inMonth = new Set(dates);

  const byEmployee = new Map<string, { name: string; byDate: Map<string, CourierDay> }>();
  for (const d of days) {
    if (!inMonth.has(d.date)) continue;
    const row = byEmployee.get(d.employee_id) ?? { name: d.name, byDate: new Map<string, CourierDay>() };
    row.byDate.set(d.date, d);
    byEmployee.set(d.employee_id, row);
  }

  // Сокращения — только по местам, которые в месяце встретились.
  const labels: string[] = [];
  for (const { byDate } of byEmployee.values())
    for (const d of byDate.values()) if (d.state.kind === "other_place") labels.push(d.state.label);
  const codes = placeCodes(labels);

  const details: CourierMonth["details"] = [];
  const rows: MonthRow[] = [];
  for (const [employee_id, { name, byDate }] of byEmployee) {
    let unfilledInRow = 0;
    const cells = dates.map((date): MonthCell => {
      const d = byDate.get(date);
      if (!d) return { date, kind: "blank", code: "", note: false };
      // «Не заполнено» — только у нынешних FLEX, в рабочий день, не в будущем и не раньше начала учёта.
      const unfilled = d.is_flex && workdays.has(date) && date <= today && trackingFrom !== null && date >= trackingFrom;
      const { kind, code } = cellOf(d.state, codes, external, unfilled);
      if (kind === "unfilled") unfilledInRow++;
      // Заметку к больничному наружу не отдаём: «krank bis Fr» в файле — это диагноз.
      const note = d.state.kind === "absent" && external ? "" : d.note.trim();
      // Заметка без места (воскресенье, до учёта) тоже должна быть достижима: строка есть, пока есть текст.
      if (kind !== "blank" || note !== "") details.push({ date, name, where: where(d.state), note });
      return { date, kind, code, note: note !== "" };
    });
    rows.push({ employee_id, name, cells, unfilled: unfilledInRow });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name, "de"));
  details.sort((a, b) => compare(a.date, b.date) || a.name.localeCompare(b.name, "de"));

  return {
    days: dates.map((date) => ({ date, workday: workdays.has(date) })),
    rows,
    legend: [...codes].map(([label, code]) => ({ code, label })),
    unfilled: rows.reduce((s, r) => s + r.unfilled, 0),
    trackingFrom,
    details,
  };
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
