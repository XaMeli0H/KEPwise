// src/lib/worktime/day-input.ts — строка ввода дня (§ 6.2 спека): черновик полей как
// их набрали, разбор тем же parse.ts, что и у распознавания, и сборка DayEntry.
//
// Чистый модуль без React: его читают DayRowEditor (страница сотрудника и всплывающий
// редактор таблицы месяца) и тесты. Неоднозначное («0,5» в паузе — 30 или 50 мин?)
// никогда не решается молча: строка не сохраняется, пока человек не выберет вариант.
import { MAX_DAY_MINUTES, dayError, netMinutes, type DayCode, type DayEntry, type DayRecord } from "./model";
import { formatMinutes, parseClock, parseDuration, parsePause, type Parsed } from "./parse";

/** Коды, которые человек выбирает в строке (§ 3.1). `X` — только показ скрытого маской. */
export const DAY_CODES = ["K", "U", "UU", "F", "SA", "SU", "WE", "FREI"] as const satisfies readonly DayCode[];

export interface DayDraft {
  start: string;
  pause: string;
  end: string;
  /** "" — без кода; "X" — скрытый маской код (оставить как есть). */
  code: string;
  /** Часы отсутствия у SA/SU. */
  absent: string;
  /** Dauer с листа. */
  dauer: string;
  /** aufgezeichnet am, ISO-дата. */
  recorded: string;
}

export type DraftField = "start" | "pause" | "end" | "absent" | "dauer";

export const EMPTY_DRAFT: DayDraft = { start: "", pause: "", end: "", code: "", absent: "", dauer: "", recorded: "" };

export type FieldState =
  | { status: "empty" }
  | { status: "ok"; value: string | number }
  /** `hint: "24"` — набрано 24:00, такого времени суток нет: подсказать «0:00». */
  | { status: "invalid"; hint?: "24" }
  | { status: "ambiguous"; options: number[] };

export interface DraftResult {
  fields: Record<DraftField, FieldState>;
  /** Готовый день; null — все поля пусты (сохранение = стереть день). */
  entry: DayEntry | null;
  /** Ключ словаря, почему строку нельзя сохранить; null — можно. */
  error: string | null;
  /** Чистое время по распознанному (для «Часы» рядом со строкой). */
  netMinutes: number | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_24 = /^\s*24(?:[:.,]?0{0,2})?\s*$/;

/** Пауза так, как её пишут на листе: минутами (10–180), иначе h:mm — «5» читалось бы как 5 ч. */
export function formatPause(minutes: number): string {
  return minutes >= 10 && minutes <= 180 ? String(minutes) : formatMinutes(minutes);
}

/** Черновик из сохранённого дня. */
export function draftFrom(e: DayEntry | null | undefined): DayDraft {
  if (!e) return EMPTY_DRAFT;
  return {
    start: e.startsAt ?? "",
    pause: e.pauseMinutes == null ? "" : formatPause(e.pauseMinutes),
    end: e.endsAt ?? "",
    code: e.code ?? "",
    absent: e.absentMinutes == null ? "" : formatMinutes(e.absentMinutes),
    dauer: e.writtenMinutes == null ? "" : formatMinutes(e.writtenMinutes),
    recorded: e.recordedOn ?? "",
  };
}

function fieldState<T extends string | number>(p: Parsed<T>, raw: string, clock = false): FieldState {
  if (p.ok) return { status: "ok", value: p.value };
  if (p.reason === "empty") return { status: "empty" };
  if (p.reason === "ambiguous" && p.options) return { status: "ambiguous", options: p.options as number[] };
  return clock && HOUR_24.test(raw) ? { status: "invalid", hint: "24" } : { status: "invalid" };
}

/** Неоднозначное с выбранным вариантом — уже значение. */
function withChoice(s: FieldState, choice: number | undefined): FieldState {
  if (s.status === "ambiguous" && choice !== undefined && s.options.includes(choice)) return { status: "ok", value: choice };
  return s;
}

const valueOf = (s: FieldState): string | number | null => (s.status === "ok" ? s.value : null);

/** Нужны ли часы отсутствия: только у SA и SU. */
export function codeHasAbsent(code: string): boolean {
  return code === "SA" || code === "SU";
}

/**
 * Разбор черновика. `choices` — варианты, выбранные человеком у неоднозначных полей.
 * Порядок ошибок: нечитаемое поле → невыбранный вариант → Dauer больше суток →
 * сочетание кода и времени (те же правила, что у worktime_save_days, через model.dayError).
 */
export function readDraft(
  date: string,
  d: DayDraft,
  choices: Partial<Record<DraftField, number>> = {},
): DraftResult {
  const absentOn = codeHasAbsent(d.code);
  const fields: Record<DraftField, FieldState> = {
    start: fieldState(parseClock(d.start), d.start, true),
    pause: withChoice(fieldState(parsePause(d.pause), d.pause), choices.pause),
    end: fieldState(parseClock(d.end), d.end, true),
    absent: absentOn ? withChoice(fieldState(parseDuration(d.absent), d.absent), choices.absent) : { status: "empty" },
    dauer: withChoice(fieldState(parseDuration(d.dauer), d.dauer), choices.dauer),
  };
  const recorded = d.recorded.trim();
  const startsAt = valueOf(fields.start) as string | null;
  const endsAt = valueOf(fields.end) as string | null;
  const pauseMinutes = valueOf(fields.pause) as number | null;
  // Пауза не распознана или не выбрана — часов не знаем (а не «без паузы»).
  const pauseKnown = fields.pause.status === "ok" || fields.pause.status === "empty";
  const net = pauseKnown ? netMinutes(startsAt, endsAt, pauseMinutes) : null;

  const states = Object.values(fields);
  let error: string | null = null;
  if (states.some((s) => s.status === "invalid") || (recorded !== "" && !DATE_RE.test(recorded))) error = "wtErrUnreadable";
  else if (states.some((s) => s.status === "ambiguous")) error = "wtErrPickOption";

  const code = d.code.trim() === "" ? null : (d.code.trim() as DayCode);
  const entry: DayEntry = {
    date,
    startsAt,
    endsAt,
    pauseMinutes,
    code,
    absentMinutes: absentOn ? (valueOf(fields.absent) as number | null) : null,
    writtenMinutes: valueOf(fields.dauer) as number | null,
    recordedOn: recorded === "" ? null : recorded,
  };
  const empty =
    entry.startsAt === null &&
    entry.endsAt === null &&
    entry.pauseMinutes === null &&
    entry.code === null &&
    entry.absentMinutes === null &&
    entry.writtenMinutes === null &&
    entry.recordedOn === null;

  // Одна дата записи — не день (решение 28): база такой день читает как «стереть», и
  // существующая строка пропала бы, а новая — не записалась бы молча. Строку не отправляем,
  // пока не указано время или код; стереть день — кнопкой «очистить».
  const recordedOnly =
    !empty &&
    entry.recordedOn !== null &&
    entry.startsAt === null &&
    entry.endsAt === null &&
    entry.pauseMinutes === null &&
    entry.code === null &&
    entry.absentMinutes === null &&
    entry.writtenMinutes === null;
  if (!error && recordedOnly) error = "wtRecordedOnly";

  // Dauer больше суток — ошибка записи, а не формата: свой текст, как у сервера.
  if (!error && entry.writtenMinutes !== null && entry.writtenMinutes > MAX_DAY_MINUTES) error = "errWorktimeDurationTooLong";
  if (!error && !empty) {
    const e = dayError(entry);
    if (e === "negative_time") error = "errWorktimeNegativeTime";
    else if (e) error = "errWorktimeCodeWithTimes";
  }
  return { fields, entry: empty ? null : entry, error, netMinutes: net };
}

/** Тот же ли день: сохранять нечего. */
export function sameDay(a: DayEntry | null, b: DayEntry | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.startsAt === b.startsAt &&
    a.endsAt === b.endsAt &&
    a.pauseMinutes === b.pauseMinutes &&
    a.code === b.code &&
    a.absentMinutes === b.absentMinutes &&
    a.writtenMinutes === b.writtenMinutes &&
    a.recordedOn === b.recordedOn
  );
}

/** Ближайший заполненный день раньше `date` — источник «Как вчера» (воскресенье пустое — берём субботу/пятницу). */
export function previousEntry(days: Record<string, DayRecord>, date: string): DayRecord | null {
  let best: DayRecord | null = null;
  for (const d of Object.values(days)) {
    if (d.date < date && (!best || d.date > best.date)) best = d;
  }
  return best;
}

/**
 * Черновик «как вчера»: время, пауза, код и Dauer (владелец 08.10: на листе Dauer
 * у одинаковых дней тот же, и перепечатывать его было лишним). Дата записи
 * (aufgezeichnet am) — своя у каждого дня: когда день записали, а не каким он был.
 * Скрытый маской код (`X`) не копируется: сервер принимает `X` только у дня, где в базе K.
 */
export function copyDraft(prev: DayRecord): DayDraft {
  const code = prev.code === "X" || prev.code === null ? "" : prev.code;
  return {
    ...EMPTY_DRAFT,
    start: prev.startsAt ?? "",
    pause: prev.pauseMinutes == null ? "" : formatPause(prev.pauseMinutes),
    end: prev.endsAt ?? "",
    code,
    absent: codeHasAbsent(code) && prev.absentMinutes != null ? formatMinutes(prev.absentMinutes) : "",
    dauer: prev.writtenMinutes == null ? "" : formatMinutes(prev.writtenMinutes),
  };
}
