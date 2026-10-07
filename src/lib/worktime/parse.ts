/**
 * Разбор времени так, как его пишут от руки на бумажных листах (DATEV).
 * Чистый модуль: без I/O, одинаково годится для ручного ввода и распознавания фото.
 *
 * Общие правила:
 * - пробелы по краям отбрасываются; пустая строка -> "empty";
 * - разделитель: `:` `.` или `,`; разделитель в конце ("10.") игнорируется;
 * - после разделителя: две цифры <= 59 — минуты; три цифры, где последняя 0
 *   ("5:000") — описка, хвостовой ноль отбрасывается; одна цифра — неоднозначно;
 * - неоднозначное не решается молча: reason "ambiguous" и options в порядке
 *   [десятичные часы, часы:минуты] (8,3 -> [8,3 ч = 498, 8:30 = 510]);
 *   если оба прочтения совпадают (8,0), это не неоднозначность;
 * - всё остальное — "invalid".
 *
 * Clock: "24:00" недопустимо (часы 0..23); без разделителя 1–2 цифры — часы,
 *   3–4 — ЧММ/ЧЧММ; одна цифра после разделителя ("5:3") — invalid (для
 *   времени суток десятичного прочтения нет, угадывать не берёмся).
 * Pause: без разделителя 1–9 — часы, 10–180 — минуты, иначе invalid.
 *   Хвост 25 или 50 после `.`/`,` ("0,50", "1,25") неоднозначен (0,5 ч или 0:50);
 *   с двоеточием ("0:50") — всегда ч:мм.
 *   Две цифры > 59 ("1,75") — десятичные часы.
 * Duration: целое — часы (до 999). Две цифры <= 59 — минуты, но при часах > 23
 *   (сутки столько не длятся — это сумма за период) прочтение с `,`/`.`
 *   неоднозначно: 161,30 — 161,30 ч или 161:30. С двоеточием ("163:45") — всегда
 *   ч:мм. Две цифры > 59 ("163,75") — десятичные часы.
 */
export type Parsed<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "empty" | "invalid" | "ambiguous"; options?: T[] };

const EMPTY = { ok: false, reason: "empty" } as const;
const INVALID = { ok: false, reason: "invalid" } as const;
const MAX_DURATION_HOURS = 999;
const MAX_PAUSE_MINUTES = 180;

type Split = { h: number; frac: string | null; sep: string | null } | "empty" | "invalid";

/** "5" / "5:30" / "5." -> целая часть и хвост после разделителя (null — без разделителя). */
function split(raw: string): Split {
  const s = raw.trim();
  if (s === "") return "empty";
  if (/^\d+$/.test(s)) return { h: Number(s), frac: null, sep: null };
  const m = /^(\d+)[:.,](\d*)$/.exec(s);
  if (!m) return "invalid";
  return { h: Number(m[1]), frac: m[2], sep: s[m[1].length] };
}

/** Хвост после разделителя: "" / "30" / "000" -> число минут/сотых; "x" — одна цифра. */
function normalizeFrac(frac: string): { kind: "none" } | { kind: "two"; n: number } | { kind: "one"; d: number } | null {
  if (frac === "") return { kind: "none" };
  if (frac.length === 3 && frac[2] === "0") frac = frac.slice(0, 2);
  if (frac.length === 2) return { kind: "two", n: Number(frac) };
  if (frac.length === 1) return { kind: "one", d: Number(frac) };
  return null;
}

function twoOptions(a: number, b: number): Parsed<number> {
  return a === b ? { ok: true, value: a } : { ok: false, reason: "ambiguous", options: [a, b] };
}

/** Общий разбор «часы + хвост» для Pause и Duration; ambiguousTail(n) — считать ли двузначный хвост <= 59 неоднозначным. */
function parseHoursAndFrac(h: number, frac: string, ambiguousTail: (n: number) => boolean): Parsed<number> {
  const f = normalizeFrac(frac);
  if (!f) return INVALID;
  if (f.kind === "none") return { ok: true, value: h * 60 };
  if (f.kind === "one") return twoOptions(h * 60 + f.d * 6, h * 60 + f.d * 10);
  if (f.n > 59) return { ok: true, value: h * 60 + Math.round(f.n * 0.6) };
  if (ambiguousTail(f.n)) return twoOptions(h * 60 + Math.round(f.n * 0.6), h * 60 + f.n);
  return { ok: true, value: h * 60 + f.n };
}

export function parseClock(raw: string): Parsed<string> {
  const s = split(raw);
  if (s === "empty") return EMPTY;
  if (s === "invalid") return INVALID;
  const text = raw.trim();
  let h: number;
  let m: number;
  if (s.frac === null) {
    if (text.length <= 2) {
      h = s.h;
      m = 0;
    } else if (text.length <= 4) {
      h = Number(text.slice(0, -2));
      m = Number(text.slice(-2));
    } else return INVALID;
  } else {
    if (text.split(/[:.,]/)[0].length > 2) return INVALID;
    const f = normalizeFrac(s.frac);
    if (!f || f.kind === "one") return INVALID;
    h = s.h;
    m = f.kind === "none" ? 0 : f.n;
  }
  if (h > 23 || m > 59) return INVALID;
  return { ok: true, value: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` };
}

export function parsePause(raw: string): Parsed<number> {
  const s = split(raw);
  if (s === "empty") return EMPTY;
  if (s === "invalid") return INVALID;
  if (s.frac === null) {
    if (s.h <= 9) return { ok: true, value: s.h * 60 };
    return s.h <= MAX_PAUSE_MINUTES ? { ok: true, value: s.h } : INVALID;
  }
  if (s.h > 9) return INVALID;
  // «0,50» / «1,25» с точкой или запятой — полчаса или 50 минут, спрашиваем; двоеточие — всегда ч:мм.
  const sep = s.sep;
  return parseHoursAndFrac(s.h, s.frac, (n) => sep !== ":" && (n === 25 || n === 50));
}

export function parseDuration(raw: string): Parsed<number> {
  const s = split(raw);
  if (s === "empty") return EMPTY;
  if (s === "invalid") return INVALID;
  if (s.h > MAX_DURATION_HOURS) return INVALID;
  if (s.frac === null) return { ok: true, value: s.h * 60 };
  const h = s.h;
  // Двоеточие — всегда ч:мм («163:45»), как у паузы: так KEPwise сам пишет суммы,
  // и сохранённое значение не должно спрашивать заново. Неоднозначны только `,`/`.`.
  const sep = s.sep;
  return parseHoursAndFrac(s.h, s.frac, () => sep !== ":" && h > 23);
}

/** Неоднозначное значение выбирается по ожидаемому (напр. по сумме смен); иначе остаётся как есть. */
export function resolveAmbiguous(p: Parsed<number>, expected: number | null): Parsed<number> {
  if (p.ok || p.reason !== "ambiguous" || expected === null) return p;
  return p.options?.includes(expected) ? { ok: true, value: expected } : p;
}

/** Минуты -> "h:mm", часы без ведущего нуля: 480 -> "8:00", 9825 -> "163:45", 45 -> "0:45". */
export function formatMinutes(min: number): string {
  const total = Math.round(Math.abs(min));
  const sign = min < 0 && total > 0 ? "-" : "";
  return `${sign}${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
