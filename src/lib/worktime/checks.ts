/**
 * Проверки учёта рабочего времени (§ 6.3 спека): по дню и по месяцу. Чистый модуль:
 * без I/O. Ни одна проверка не блокирует сохранение — только показывает.
 * Уровни: E — нарушение, W — предупреждение, I — информация.
 *
 * M-MILO, M-MINIJOB, M-PAYDATE, M-TYPE здесь не считаются: они в деньгах и сборке вида.
 */
import { shiftMonth } from "@/lib/fleet-usage/calendar";
import { weekday } from "@/lib/tourenplanung/week";
import { LAW } from "./law";
import { dayError, type DayRecord } from "./model";

export type FindingCode =
  | "D-DAUER" | "D-DAUER-MONTH" | "D-PART" | "D-CODE" | "D-10H" | "D-8H" | "D-BREAK" | "D-REST" | "D-SUNDAY"
  | "D-EMPTY" | "D-WE" | "D-ABS" | "D-OUT" | "D-LATE" | "M-SUM" | "M-MILO" | "M-AVG6" | "M-MINIJOB" | "M-PAYDATE" | "M-TYPE";

export interface Finding {
  code: FindingCode;
  severity: "E" | "W" | "I";
  date?: string;
  /** null — величины нет (напр. недостача у M-MILO при ставке ниже минималки: без брутто её не посчитать). */
  params?: Record<string, string | number | null>;
}

/** "hidden" — больничный у провайдера (маска): вид скрыт, ранг как у "sick". */
export type KepwiseAbsence = "vacation" | "unpaid" | "other" | "sick" | "hidden";

export interface CheckInput {
  month: string;
  /** Дни месяца сотрудника (дата = дата начала смены). */
  days: DayRecord[];
  /**
   * Конец последней смены до месяца — для D-REST первого дня. `date` — дата НАЧАЛА той смены;
   * `startsAt` обязателен: без него смену через полночь не узнать (Ende раньше Beginn = конец
   * на день позже), и отдых после ночной смены в конце прошлого месяца молча пропал бы.
   * null — Beginn у той смены не указан, конец считается в день `date`.
   */
  prevDayEnd: { date: string; startsAt: string | null; endsAt: string } | null;
  /** Рабочие дни недели организации в месяце (для D-EMPTY, D-WE). */
  workdays: Set<string>;
  /** Праздники земли в месяце. */
  holidays: Set<string>;
  /** Занятость сотрудника. */
  range: { start: string | null; end: string | null };
  /** Одобренные отсутствия из KEPwise по датам. */
  kepwiseAbsences: Map<string, KepwiseAbsence>;
  /** «Summe» с листа, минуты. */
  writtenTotal: number | null;
  /**
   * Сегодня в поясе фирмы (YYYY-MM-DD). D-EMPTY только для дней раньше сегодняшнего:
   * сегодняшний день ещё идёт, будущие ещё не наступили — пустыми они не бывают.
   */
  today: string;
}

function inRange(date: string, range: CheckInput["range"]): boolean {
  return (range.start === null || date >= range.start) && (range.end === null || date <= range.end);
}

/** В дне есть работа: внесены часы больше нуля. */
function hasWork(d: DayRecord): boolean {
  return (d.minutes ?? 0) > 0;
}

/** День внесён: часы (и «0») или код. */
function isFilled(d: DayRecord): boolean {
  return d.minutes !== null || d.code !== null;
}

/**
 * Совпадения кода листа и отсутствия KEPwise, при которых время в дне законно:
 * K — работал до болезни, SU — частичный отпуск, SA — частичное отсутствие.
 */
function workAllowedOnAbsence(code: DayRecord["code"], kind: KepwiseAbsence): boolean {
  if (code === "K") return kind === "sick" || kind === "hidden";
  if (code === "SU") return kind === "vacation";
  if (code === "SA") return true;
  return false;
}

/** Код листа ↔ какое отсутствие KEPwise его подтверждает. */
const CODE_NEEDS_ABSENCE: Partial<Record<NonNullable<DayRecord["code"]>, KepwiseAbsence>> = {
  U: "vacation",
  K: "sick",
};

export function dayFindings(input: CheckInput): Finding[] {
  const out: Finding[] = [];
  const days = [...input.days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const byDate = new Map(days.map((d) => [d.date, d]));

  // Временная перемычка (Task 3 → Task 4): проверки по времени начала/конца, паузе,
  // дате записи и Dauer с листа сняты вместе с полями дня; prevDayEnd и writtenTotal
  // во входе остаются до Task 4 и не используются.
  for (const d of days) {
    const masked = d.code === "X";
    const n = d.minutes;

    if (!inRange(d.date, input.range)) out.push({ code: "D-OUT", severity: "W", date: d.date });

    if (!masked && dayError(d) === "code_with_hours") {
      out.push({ code: "D-CODE", severity: "E", date: d.date, params: { code: d.code ?? "" } });
    }

    if (n !== null) {
      // § 3 ArbZG. «Больше 8 ч» поверх «больше 10 ч» не дублируем.
      if (n > LAW.maxDaily) out.push({ code: "D-10H", severity: "E", date: d.date, params: { netMinutes: n } });
      else if (n > LAW.regularDaily) out.push({ code: "D-8H", severity: "I", date: d.date, params: { netMinutes: n } });
    }

    // §§ 9–10 ArbZG: работа в воскресенье или праздник земли.
    if (hasWork(d)) {
      // Код F с временем — работа в праздник по § 3.1, даже если земли нет и даты нет в holidays.
      if (weekday(d.date) === 0) out.push({ code: "D-SUNDAY", severity: "W", date: d.date, params: { kind: "sunday" } });
      else if (input.holidays.has(d.date) || d.code === "F") out.push({ code: "D-SUNDAY", severity: "W", date: d.date, params: { kind: "holiday" } });
    }

    if (d.code === "WE" && input.workdays.has(d.date) && !input.holidays.has(d.date)) {
      out.push({ code: "D-WE", severity: "W", date: d.date });
    }

    if (!masked) {
      const kind = input.kepwiseAbsences.get(d.date);
      if (kind && kind !== "other" && hasWork(d) && !workAllowedOnAbsence(d.code, kind)) {
        out.push({ code: "D-ABS", severity: "W", date: d.date, params: { reason: "work_on_absence", kind } });
      }
      const needs = d.code ? CODE_NEEDS_ABSENCE[d.code] : undefined;
      if (needs && kind !== needs) {
        out.push({ code: "D-ABS", severity: "W", date: d.date, params: { reason: "code_without_record", code: d.code ?? "" } });
      }
    }
  }

  // D-EMPTY: только если у сотрудника в месяце есть хоть одна запись, и только за прошедшие
  // дни — в идущем месяце будущее «без часов» ещё не наступило.
  const anyRecord = days.some(isFilled);
  if (anyRecord) {
    for (const date of [...input.workdays].sort()) {
      if (date >= input.today) continue;
      if (!date.startsWith(input.month) || !inRange(date, input.range) || input.holidays.has(date)) continue;
      const d = byDate.get(date);
      if (d && isFilled(d)) continue;
      out.push({ code: "D-EMPTY", severity: "W", date });
    }
  }

  return out;
}

export interface AvgInput {
  /** Целевой месяц: окно — он и 5 календарных месяцев до него. */
  month: string;
  history: { month: string; workedMinutes: number; recordCount: number; werktage: number }[];
}

/**
 * M-AVG6 (§ 3 ArbZG): среднее за 6 календарных месяцев (целевой и 5 до него) > 8 ч на
 * Werktag. В расчёт — месяцы окна с хоть одной записью (пустой месяц окна не заменяется более
 * ранним); Werktage уже без отпуска и болезни (см. `werktage`).
 * Меньше 6 месяцев с записями — W «прогноз по N месяцам», полные 6 — E.
 */
export function avgFinding(input: AvgInput): Finding | null {
  const from = shiftMonth(input.month, 1 - LAW.avgMonths);
  const months = input.history.filter((h) => h.month >= from && h.month <= input.month && h.recordCount > 0);
  const worked = months.reduce((s, h) => s + h.workedMinutes, 0);
  const days = months.reduce((s, h) => s + h.werktage, 0);
  if (months.length === 0 || days === 0) return null;
  const avg = worked / days;
  if (avg <= LAW.regularDaily) return null;
  return {
    code: "M-AVG6",
    severity: months.length >= LAW.avgMonths ? "E" : "W",
    params: { months: months.length, avgMinutes: Math.round(avg), limitMinutes: LAW.regularDaily },
  };
}
