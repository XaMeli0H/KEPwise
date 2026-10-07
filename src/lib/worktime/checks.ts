/**
 * Проверки учёта рабочего времени (§ 6.3 спека): по дню и по месяцу. Чистый модуль:
 * без I/O. Ни одна проверка не блокирует сохранение — только показывает.
 * Уровни: E — нарушение, W — предупреждение, I — информация.
 *
 * M-MILO, M-MINIJOB, M-PAYDATE, M-TYPE здесь не считаются: они в деньгах и сборке вида.
 */
import { shiftMonth } from "@/lib/fleet-usage/calendar";
import { addDays, weekday } from "@/lib/tourenplanung/week";
import { LAW } from "./law";
import { dayError, netMinutes, type DayRecord } from "./model";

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

export type KepwiseAbsence = "vacation" | "unpaid" | "other" | "sick";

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

const DAY_MS = 86_400_000;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Минуты от эпохи для даты + времени. */
function absMinutes(date: string, hhmm: string): number {
  return (Date.parse(`${date}T00:00:00Z`) / DAY_MS) * 1440 + toMinutes(hhmm);
}

/** Абсолютный конец смены: Ende раньше Beginn — на следующий день. */
function shiftEnd(date: string, startsAt: string | null | undefined, endsAt: string): number {
  const overnight = startsAt != null && toMinutes(endsAt) < toMinutes(startsAt);
  return absMinutes(overnight ? addDays(date, 1) : date, endsAt);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function inRange(date: string, range: CheckInput["range"]): boolean {
  return (range.start === null || date >= range.start) && (range.end === null || date <= range.end);
}

function net(d: DayRecord): number | null {
  return d.netMinutes ?? netMinutes(d.startsAt, d.endsAt, d.pauseMinutes);
}

/** В дне есть работа: указано время. */
function hasWork(d: DayRecord): boolean {
  return d.startsAt !== null || d.endsAt !== null;
}

/**
 * Совпадения кода листа и отсутствия KEPwise, при которых время в дне законно:
 * K — работал до болезни, SU — частичный отпуск, SA — частичное отсутствие.
 */
function workAllowedOnAbsence(code: DayRecord["code"], kind: KepwiseAbsence): boolean {
  if (code === "K") return kind === "sick";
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

  // Конец предыдущей смены для § 5 ArbZG — идёт по строкам в порядке дат.
  let prevEnd: number | null = input.prevDayEnd
    ? shiftEnd(input.prevDayEnd.date, input.prevDayEnd.startsAt, input.prevDayEnd.endsAt)
    : null;

  for (const d of days) {
    const masked = d.code === "X";
    const n = net(d);
    const pause = d.pauseMinutes ?? 0;

    if (!inRange(d.date, input.range)) out.push({ code: "D-OUT", severity: "W", date: d.date });

    // § 17 MiLoG: время без пары и без кода — запись неполная.
    if (d.code === null && (d.startsAt === null) !== (d.endsAt === null)) {
      out.push({ code: "D-PART", severity: "E", date: d.date });
    }

    if (!masked && dayError(d) === "code_with_times") {
      out.push({ code: "D-CODE", severity: "E", date: d.date, params: { code: d.code ?? "" } });
    }

    if (n !== null) {
      // § 3 ArbZG. «Больше 8 ч» поверх «больше 10 ч» не дублируем.
      if (n > LAW.maxDaily) out.push({ code: "D-10H", severity: "E", date: d.date, params: { netMinutes: n } });
      else if (n > LAW.regularDaily) out.push({ code: "D-8H", severity: "I", date: d.date, params: { netMinutes: n } });

      // § 4 ArbZG.
      const required = n > LAW.break9.after ? LAW.break9.min : n > LAW.break6.after ? LAW.break6.min : 0;
      if (pause < required) {
        out.push({ code: "D-BREAK", severity: "E", date: d.date, params: { netMinutes: n, pauseMinutes: pause, requiredMinutes: required } });
      }
    }

    // § 5 ArbZG: от конца прошлой смены до начала этой.
    if (d.startsAt !== null) {
      if (prevEnd !== null) {
        const rest = absMinutes(d.date, d.startsAt) - prevEnd;
        if (rest < LAW.restWarn) out.push({ code: "D-REST", severity: "E", date: d.date, params: { restMinutes: rest } });
        else if (rest < LAW.rest) out.push({ code: "D-REST", severity: "W", date: d.date, params: { restMinutes: rest } });
      }
    }
    if (d.endsAt !== null && d.startsAt !== null) prevEnd = shiftEnd(d.date, d.startsAt, d.endsAt);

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

    // § 17 Abs. 1 MiLoG: записано позже 7-го дня.
    if (d.recordedOn !== null) {
      const late = daysBetween(d.date, d.recordedOn);
      if (late > LAW.recordDays) out.push({ code: "D-LATE", severity: "E", date: d.date, params: { daysLate: late } });
    }
  }

  // D-EMPTY: только если у сотрудника в месяце есть хоть одна запись, и только за прошедшие
  // дни — в идущем месяце будущее «без часов» ещё не наступило.
  const anyRecord = days.some((d) => hasWork(d) || d.code !== null);
  if (anyRecord) {
    for (const date of [...input.workdays].sort()) {
      if (date >= input.today) continue;
      if (!date.startsWith(input.month) || !inRange(date, input.range) || input.holidays.has(date)) continue;
      const d = byDate.get(date);
      if (d && (hasWork(d) || d.code !== null)) continue;
      out.push({ code: "D-EMPTY", severity: "W", date });
    }
  }

  out.push(...dauerFindings(days));

  // M-SUM: «Summe» с листа против суммы строк (Dauer с листа, иначе чистое время).
  if (input.writtenTotal !== null) {
    const rowsTotal = days.reduce((s, d) => s + (d.writtenMinutes ?? net(d) ?? 0), 0);
    if (rowsTotal !== input.writtenTotal) {
      out.push({ code: "M-SUM", severity: "W", params: { writtenTotal: input.writtenTotal, rowsTotal } });
    }
  }

  return out;
}

/**
 * D-DAUER: Dauer с листа ≠ чистому времени. Если во всех строках с временем и Dauer
 * разница одна и та же (не ноль) — это не ошибки строк, а правило листа («Dauer
 * считает время с паузой»): одно D-DAUER-MONTH. Одной строки для такого вывода мало.
 */
function dauerFindings(days: DayRecord[]): Finding[] {
  const rows = days
    .filter((d) => d.code !== "X" && d.writtenMinutes !== null && net(d) !== null)
    .map((d) => ({ date: d.date, written: d.writtenMinutes as number, net: net(d) as number }));
  const deltas = new Set(rows.map((r) => r.written - r.net));
  if (rows.length >= 2 && deltas.size === 1) {
    const [delta] = deltas;
    return delta === 0 ? [] : [{ code: "D-DAUER-MONTH", severity: "W", params: { deltaMinutes: delta } }];
  }
  return rows
    .filter((r) => r.written !== r.net)
    .map((r) => ({ code: "D-DAUER" as const, severity: "W" as const, date: r.date, params: { writtenMinutes: r.written, netMinutes: r.net } }));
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
