// src/lib/tourenplanung/courier-month.ts — таблица «курьеры × дни» за месяц.
//
// Чистая логика без I/O (спек 2026-10-11-flex-courier-day-plan, § 6.3–6.4).
// На входе дни курьеров из `courierDays`, на выходе то, что рисуют экран, PDF и
// Excel: клетки с кодами, легенда мест, счётчик «не заполнено» и список «по дням».
import type { CourierDay, CourierState } from "./courier";

export type MonthCellKind = "drives" | "help" | "place" | "own" | "U" | "UU" | "EZ" | "FR" | "K" | "A" | "unfilled" | "blank";
export interface MonthCell {
  date: string;
  kind: MonthCellKind;
  code: string;
  note: boolean;
  /** Место вписано руками, а не выбрано из локаций фирмы: `withoutNotes` прячет его подпись и код. */
  custom?: true;
  /**
   * Только экран: день, когда человек в фирме не работает (ушёл, ещё не вышел), а живая запись
   * осталась. Клетка пустая и серая, как соседние, но экран помечает её знаком: запись можно
   * снять. `"note"` — запись была одной заметкой: `withoutNotes` такую пометку убирает. В файле
   * наружу (`external`) пометки не бывает.
   */
  leftover?: "entry" | "note";
}
export interface MonthRow {
  employee_id: string;
  name: string;
  cells: MonthCell[];
  unfilled: number;
  /** Весь месяц человек вне фирмы — строка стоит только ради записей, которые осталось снять (экран). */
  leftoverOnly?: true;
}
export interface CourierMonth {
  days: { date: string; workday: boolean }[];
  rows: MonthRow[];
  /** Только сокращения мест этого месяца: код → полное название. */
  legend: { code: string; label: string }[];
  unfilled: number;
  trackingFrom: string | null;
  /** Лист «по дням» и список заметок экрана: по дате, затем по имени. */
  details: { date: string; employee_id: string; name: string; where: string; note: string }[];
}

/** Знак «не заполнено» в клетке. */
const UNFILLED = "—";
/** Свои коды листа: сокращение места не должно с ними совпасть. */
const RESERVED = ["HD", "U", "UU", "EZ", "FR", "K", "A"];
/** Ведущее слово, которое сокращению не помогает: «Depot Köln» — это «Köln». */
const LEADING_WORD = /^(?:depot|депо|standort)(?:[\s\-–:,.]+|$)/iu;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Сокращения мест: первые 3 буквы-цифры названия без ведущего «Depot» / «Депо» /
 * «Standort», в верхнем регистре. Занятый код (в том числе `HD` своего депо) —
 * первые 2 знака и цифра 2, 3, … Названия берутся по алфавиту, поэтому
 * результат не зависит от порядка на входе.
 */
export function placeCodes(labels: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set(RESERVED);
  for (const label of [...new Set(labels)].sort((a, b) => compare(a.toLowerCase(), b.toLowerCase()) || compare(a, b))) {
    out.set(label, freeCode(label, taken));
  }
  return out;
}

/** Сокращение одного названия, не занятое в `taken`; занимает его. */
function freeCode(label: string, taken: Set<string>): string {
  const rest = label.trim().replace(LEADING_WORD, "");
  // От названия остались одни слова-пустышки («Depot») — берём его как есть.
  const chars = Array.from(rest || label.trim()).filter((c) => /[\p{L}\p{N}]/u.test(c));
  let base = Array.from((chars.join("") || "ORT").toUpperCase()).slice(0, 3).join("");
  // Одни цифры в файле не отличить от номера тура: «Depot 12» → «O12» (Ort).
  if (/^\p{N}+$/u.test(base)) base = Array.from(`O${base}`).slice(0, 3).join("");
  let code = base;
  for (let n = 2; taken.has(code); n++) code = `${Array.from(base).slice(0, 2).join("")}${n}`;
  taken.add(code);
  return code;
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
      return { kind: "own", code: "HD" };
    case "other_place":
      return { kind: "place", code: codes.get(state.label) ?? "" };
    case "frei":
      return { kind: "FR", code: "FR" };
    case "absent": {
      const r = state.absence.reason;
      if (r === "vacation") return { kind: "U", code: "U" };
      if (r === "unpaid") return { kind: "UU", code: "UU" };
      if (r === "parental") return { kind: "EZ", code: "EZ" };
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
    // Кто в этом месяце в фирме не работал ни дня (ушёл раньше, выйдет позже), в листе не стоит:
    // файл заказчику — про тех, кто работал. На экране строка остаётся, только если на эти дни
    // есть живая запись: иначе её нечем найти и снять (решение 45).
    const dayList = [...byDate.values()];
    const leftoverOnly = dayList.every((d) => d.state.kind === "outside");
    if (leftoverOnly && (external || !dayList.some((d) => d.entry))) continue;
    let unfilledInRow = 0;
    const cells = dates.map((date): MonthCell => {
      const d = byDate.get(date);
      if (!d) return { date, kind: "blank", code: "", note: false };
      // «Не заполнено» — только у нынешних FLEX, в рабочий день, не в будущем и не раньше начала учёта.
      const unfilled = d.is_flex && workdays.has(date) && date <= today && trackingFrom !== null && date >= trackingFrom;
      const { kind, code } = cellOf(d.state, codes, external, unfilled);
      if (kind === "unfilled") unfilledInRow++;
      // Заметку к больничному наружу не отдаём: «krank bis Fr» в файле — это диагноз.
      // День вне работы в фирме (ушёл, ещё не вышел) заметку не несёт нигде, ни на экране, ни в
      // файле: больничный такого дня уже не «отсутствие», и «krank bis Fr», написанная на неделю
      // вперёд, уехала бы в лист «Tage» под пустой клеткой. Запись снимают в «Дне» («Больше не FLEX»).
      const hidden = d.state.kind === "outside" || (d.state.kind === "absent" && external);
      const note = hidden ? "" : d.note.trim();
      // Заметка без места (воскресенье, до учёта) тоже должна быть достижима: строка есть, пока есть текст.
      if (kind !== "blank" || note !== "") details.push({ date, employee_id, name, where: where(d.state), note });
      const cell: MonthCell = { date, kind, code, note: note !== "" };
      if (d.state.kind === "other_place" && d.state.custom) cell.custom = true;
      if (!external && d.state.kind === "outside" && d.entry) cell.leftover = d.entry.kind === "note" ? "note" : "entry";
      return cell;
    });
    const row: MonthRow = { employee_id, name, cells, unfilled: unfilledInRow };
    if (leftoverOnly) row.leftoverOnly = true;
    rows.push(row);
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
 *
 * Название места, вписанное руками, — тот же свободный текст («Arzt / krank zu Hause»):
 * все такие места сходятся в один код и одну строку легенды с подписью `hiddenPlace`
 * (её даёт вызывающий: экран — на языке человека, файл — немецкую). Локация, выбранная из
 * списка фирмы, и номера туров остаются как есть.
 *
 * Пометка «запись после ухода» у клетки, где записью была одна заметка, снимается тоже, а
 * строка, стоявшая только ради таких заметок, уходит: о заметке не должно говорить ничего.
 */
export function withoutNotes(sheet: CourierMonth, hiddenPlace: string): CourierMonth {
  // Ключ — «сотрудник|дата», не имя: два однофамильца иначе делили бы одну клетку.
  const key = (employeeId: string, date: string) => `${employeeId}|${date}`;
  const filled = new Set<string>(); // клетки, у которых есть что показать без заметки
  const typed = new Set<string>(); // клетки с местом, вписанным руками
  const listed = new Set<string>(); // коды мест, выбранных из локаций фирмы
  for (const r of sheet.rows) {
    for (const c of r.cells) {
      if (c.kind !== "blank") filled.add(key(r.employee_id, c.date));
      if (c.kind !== "place") continue;
      if (c.custom) typed.add(key(r.employee_id, c.date));
      else listed.add(c.code);
    }
  }
  // Строка легенды живёт, пока её кодом подписан хоть один день из списка фирмы.
  const legend = sheet.legend.filter((l) => listed.has(l.code));
  let hiddenCode = "";
  if (typed.size) {
    hiddenCode = freeCode(hiddenPlace, new Set([...RESERVED, ...legend.map((l) => l.code)]));
    legend.push({ code: hiddenCode, label: hiddenPlace });
  }
  const rows = sheet.rows
    .map((r): MonthRow => ({
      ...r,
      cells: r.cells.map((c): MonthCell => {
        const { leftover, ...rest } = c;
        const cell: MonthCell = c.custom ? { ...rest, code: hiddenCode, note: false } : { ...rest, note: false };
        if (leftover === "entry") cell.leftover = leftover;
        return cell;
      }),
    }))
    .filter((r) => !r.leftoverOnly || r.cells.some((c) => c.leftover));
  return {
    ...sheet,
    rows,
    legend,
    details: sheet.details
      .filter((d) => filled.has(key(d.employee_id, d.date)))
      .map((d) => ({ ...d, where: typed.has(key(d.employee_id, d.date)) ? hiddenPlace : d.where, note: "" })),
  };
}
