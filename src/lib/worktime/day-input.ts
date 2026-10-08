// src/lib/worktime/day-input.ts — строка ввода дня: черновик полей как их набрали,
// разбор тем же parse.ts, что и у распознавания, и сборка DayEntry. День — это часы
// (минуты) и необязательный код; времени начала и конца в учёте нет.
//
// Чистый модуль без React: его читают редакторы дня и тесты. Неоднозначное («161,30»)
// никогда не решается молча: строка не сохраняется, пока человек не выберет вариант.
import { MAX_DAY_MINUTES, dayError, type DayCode, type DayEntry, type DayRecord } from "./model";
import { formatMinutes, parseDuration, type Parsed } from "./parse";

/** Коды, которые человек выбирает в строке. `X` — только показ скрытого маской. */
export const DAY_CODES = ["K", "U", "UU", "F", "SA", "SU", "WE", "FREI"] as const satisfies readonly DayCode[];

export interface DayDraft {
  /** Отработанные часы как набраны: «8,5», «8:30». */
  hours: string;
  /** "" — без кода; "X" — скрытый маской код (оставить как есть). */
  code: string;
  /** Часы отсутствия у SA/SU. */
  absent: string;
}

export type DraftField = "hours" | "absent";

export const EMPTY_DRAFT: DayDraft = { hours: "", code: "", absent: "" };

export type FieldState =
  | { status: "empty" }
  | { status: "ok"; value: string | number }
  | { status: "invalid" }
  | { status: "ambiguous"; options: number[] };

export interface DraftResult {
  fields: Record<DraftField, FieldState>;
  /** Готовый день; null — все поля пусты (сохранение = стереть день). */
  entry: DayEntry | null;
  /** Ключ словаря, почему строку нельзя сохранить; null — можно. */
  error: string | null;
}

/** Черновик из сохранённого дня. */
export function draftFrom(e: DayEntry | null | undefined): DayDraft {
  if (!e) return EMPTY_DRAFT;
  return {
    hours: e.minutes == null ? "" : formatMinutes(e.minutes),
    code: e.code ?? "",
    absent: e.absentMinutes == null ? "" : formatMinutes(e.absentMinutes),
  };
}

function fieldState<T extends string | number>(p: Parsed<T>): FieldState {
  if (p.ok) return { status: "ok", value: p.value };
  if (p.reason === "empty") return { status: "empty" };
  if (p.reason === "ambiguous" && p.options) return { status: "ambiguous", options: p.options as number[] };
  return { status: "invalid" };
}

/** Неоднозначное с выбранным вариантом — уже значение. */
function withChoice(s: FieldState, choice: number | undefined): FieldState {
  if (s.status === "ambiguous" && choice !== undefined && s.options.includes(choice)) return { status: "ok", value: choice };
  return s;
}

const valueOf = (s: FieldState): number | null => (s.status === "ok" ? (s.value as number) : null);

/** Нужны ли часы отсутствия: только у SA и SU. */
export function codeHasAbsent(code: string): boolean {
  return code === "SA" || code === "SU";
}

/**
 * Разбор черновика. `choices` — варианты, выбранные человеком у неоднозначных полей.
 * `virtual` — виртуальный день, поверх которого вводят часы: часы в F оставляют код
 * (работа в праздник), в K/U/UU код снимается — человек работал, и встаёт D-ABS.
 * Снимается только код самого виртуального дня или пустой: явно выбранный SU/SA остаётся.
 * X (скрытый больничный у провайдера) остаётся X: часов у него нет, строка не
 * сохранится (поле часов на такой строке и так отключено).
 * Порядок ошибок: нечитаемое поле → невыбранный вариант → больше суток →
 * сочетание кода и часов (те же правила, что у worktime_save_days, через model.dayError).
 */
export function readDraft(
  date: string,
  d: DayDraft,
  virtual: DayRecord | null = null,
  choices: Partial<Record<DraftField, number>> = {},
): DraftResult {
  const absentOn = codeHasAbsent(d.code);
  const fields: Record<DraftField, FieldState> = {
    hours: withChoice(fieldState(parseDuration(d.hours)), choices.hours),
    absent: absentOn ? withChoice(fieldState(parseDuration(d.absent)), choices.absent) : { status: "empty" },
  };
  const minutes = valueOf(fields.hours);

  let error: string | null = null;
  const states = Object.values(fields);
  if (states.some((s) => s.status === "invalid")) error = "wtErrUnreadable";
  else if (states.some((s) => s.status === "ambiguous")) error = "wtErrPickOption";
  else if (minutes !== null && minutes > MAX_DAY_MINUTES) error = "errWorktimeDurationTooLong";

  let code: DayCode | null = d.code.trim() === "" ? null : (d.code.trim() as DayCode);
  // Снимается только код самого виртуального дня (или пустой): явно выбранный SU/SA
  // поверх отпуска — частичный день отсутствия, его сохраняем как набрали.
  if (virtual && minutes !== null && minutes > 0 && (code === null || code === virtual.code)) {
    code = keepsCode(virtual.code) ? virtual.code : null;
  }
  const entry: DayEntry = {
    date,
    minutes,
    code,
    absentMinutes: code !== null && codeHasAbsent(code) ? valueOf(fields.absent) : null,
  };
  const empty = entry.minutes === null && entry.code === null && entry.absentMinutes === null;
  if (!error && !empty && dayError(entry)) error = "errWorktimeCodeWithHours";
  return { fields, entry: empty ? null : entry, error };
}

/** Тот же ли день: сохранять нечего. */
export function sameDay(a: DayEntry | null, b: DayEntry | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.minutes === b.minutes && a.code === b.code && a.absentMinutes === b.absentMinutes;
}

/**
 * Ближайший день с часами раньше `date` — источник «Как вчера» (воскресенье пустое —
 * берём субботу/пятницу). Виртуальные дни (отпуск, больничный из KEPwise) и дни только
 * с кодом не копируются.
 */
export function previousEntry(days: Record<string, DayRecord>, date: string): DayRecord | null {
  let best: DayRecord | null = null;
  for (const d of Object.values(days)) {
    if (d.source === "kepwise" || (d.minutes ?? 0) <= 0) continue;
    if (d.date < date && (!best || d.date > best.date)) best = d;
  }
  return best;
}

/**
 * Черновик «как вчера»: часы и код. Скрытый маской код (`X`) не копируется: сервер
 * принимает `X` только у дня, где в базе K.
 */
export function copyDraft(prev: DayRecord): DayDraft {
  const code = prev.code === "X" || prev.code === null ? "" : prev.code;
  return {
    hours: prev.minutes == null ? "" : formatMinutes(prev.minutes),
    code,
    absent: codeHasAbsent(code) && prev.absentMinutes != null ? formatMinutes(prev.absentMinutes) : "",
  };
}

/**
 * Код виртуального дня, который часы поверх него сохраняют: F (работа в праздник).
 * X не снимается — у провайдера поле часов на такой строке отключено.
 */
function keepsCode(code: DayCode | null): boolean {
  return code === "F" || code === "X";
}

/**
 * Черновик после ввода в поле часов. Поверх виртуальной K/U/UU работа снимает код —
 * так сохранит readDraft, и селект должен показывать то же; стёрли часы — код
 * виртуального дня возвращается. «0» — не работа: код остаётся.
 */
export function draftWithHours(d: DayDraft, hours: string, virtual: DayRecord | null): DayDraft {
  const next = { ...d, hours };
  if (!virtual || keepsCode(virtual.code) || virtual.code === null) return next;
  const p = parseDuration(hours);
  const works = (p.ok && p.value > 0) || (!p.ok && p.reason !== "empty");
  if (works && d.code === virtual.code) return { ...next, code: "", absent: "" };
  if (hours.trim() === "" && d.code === "") return { ...next, code: virtual.code };
  return next;
}

/**
 * Сервер прислал другой день (`next`) вместо сверенного (`synced`): заменить ли черновик?
 * Да — если черновик и есть сверенный день (ничего не набрано) или уже совпадает с
 * пришедшим; черновик читается поверх сверенного виртуального дня, как его и сохраняли
 * (часы в U → без кода). Да — и если черновик пуст, а пришёл виртуальный день: стёрли
 * сохранённую запись поверх отпуска, отпуск снова виден.
 */
export function shouldResync(
  date: string,
  d: DayDraft,
  choices: Partial<Record<DraftField, number>>,
  synced: DayRecord | null,
  next: DayRecord | null,
): boolean {
  const current = readDraft(date, d, synced?.source === "kepwise" ? synced : null, choices).entry;
  return sameDay(current, synced) || sameDay(current, next) || (current === null && next?.source === "kepwise");
}
