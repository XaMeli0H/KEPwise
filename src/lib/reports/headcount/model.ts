// src/lib/reports/headcount/model.ts — «Численность по месяцам» (Personalbestand).
//
// Бумажный лист клиента (спек 03.10, раздел A): Jahr/Monat × десять строк, значение
// месяца — состав на ПОСЛЕДНИЙ день месяца (как `ma_headcount_avg`), текущий месяц —
// на сегодня в поясе фирмы, будущие — пусто, месяцы до первого приёма фирмы — «x».
//
// Одна категория на человека на дату (решение после прогулки, п. 2), порядок:
// стажёр → GF → Minijob → Teilzeit → Voll. Поэтому суммы всегда сходятся:
//   Vollzeit = Voll KEP + Praktikanten + Voll Büro + GF
//   Teilzeit = Teil KEP + Teil Büro + Minijob
//   Gesamt   = Vollzeit + Teilzeit
//
// KEP — ТОЛЬКО водитель и бригадир (решение владельца). Это не правило Marktzugang,
// где KEP шире (диспетчер, Verkehrsleiter, Fuhrparkleiter).
//
// Без I/O: маршрут читает сотрудников, здесь только счёт. Даты — YYYY-MM-DD,
// сравниваются строками (совпадает с календарём).

export const HEADCOUNT_ROWS = [
  "total",
  "fullTime",
  "partTime",
  "kepFull",
  "kepPart",
  "interns",
  "officeFull",
  "officePart",
  "miniJob",
  "managingDirector",
] as const;

export type HeadcountRow = (typeof HEADCOUNT_ROWS)[number];
export type HeadcountCounts = Record<HeadcountRow, number>;

/** Категория человека на дату — ровно одна. */
export type HeadcountCategory = "interns" | "managingDirector" | "miniJob" | "kepPart" | "officePart" | "kepFull" | "officeFull";

/** KEP-роли отчёта (решение владельца 03.10): только за рулём и бригадир. */
export const HEADCOUNT_KEP_ROLES: readonly string[] = ["driver", "foreman"];

export type HeadcountEmployee = {
  employment_type: string | null;
  job_role: string | null;
  employed_since: string | null;
  employed_until: string | null;
  /** Дата архивации в поясе фирмы (не момент UTC). */
  archived_on: string | null;
  internship_started_on: string | null;
  job_role_since: string | null;
  /**
   * Создан импортом и должность ни разу не меняли (job_role по умолчанию — «водитель»):
   * подозрение, что должности в файле не было. Только для примечания «prüfen».
   */
  imported_default_role?: boolean;
};

/** Значение месяца: число, «x» (фирмы ещё не было) или null (месяц впереди). */
export type HeadcountCell = HeadcountCounts | "x" | null;

export type HeadcountYear = {
  year: number;
  months: HeadcountCell[];
  /** Среднее по заполненным месяцам, 2 знака; null — ни одного заполненного. */
  average: HeadcountCounts | null;
};

export type HeadcountNotes = {
  /** Ни даты контракта, ни начала практики — не посчитаны нигде. */
  noStartDate: number;
  /** Импортированы без должности: стоит «водитель» по умолчанию — проверить. */
  importedDefaultDriver: number;
  /** Вид занятости не указан — посчитаны как Vollzeit. */
  unknownType: number;
  /** Должность «Geschäftsführung» без вида «Geschäftsführer» — не в строке GF. */
  managementWithoutGf: number;
  /** Сменили должность внутри периода — прошлые месяцы по сегодняшней. */
  positionChanges: number;
};

export type HeadcountReport = {
  years: HeadcountYear[];
  notes: HeadcountNotes;
  /** Первая дата начала (контракт или практика) в фирме; null — дат нет ни у кого. */
  firstStart: string | null;
  /** Нечего считать: ни у кого нет даты начала. */
  empty: boolean;
};

/** Пределы периода: не больше 15 лет за раз (решение маршрута). */
export const HEADCOUNT_MAX_YEARS = 15;

const pad = (n: number) => String(n).padStart(2, "0");

/** Последний день месяца (month — 1…12). */
export function monthEnd(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(last)}`;
}

function zero(): HeadcountCounts {
  return Object.fromEntries(HEADCOUNT_ROWS.map((r) => [r, 0])) as HeadcountCounts;
}

/** Самое раннее начало человека: контракт или практика. */
function startOf(e: HeadcountEmployee): string | null {
  const a = e.employed_since;
  const b = e.internship_started_on;
  if (a && b) return a < b ? a : b;
  return a ?? b ?? null;
}

/** Конец: `coalesce(employed_until, archived_on, ∞)` — как `ma_headcount`. */
function endOf(e: HeadcountEmployee): string | null {
  return e.employed_until ?? e.archived_on ?? null;
}

/** В составе на дату D: начал (контракт или практика) и ещё не ушёл. */
export function countedOn(e: HeadcountEmployee, d: string): boolean {
  const start = startOf(e);
  if (!start || start > d) return false;
  const end = endOf(e);
  return !end || end >= d;
}

/** Стажёр на D: практика началась, контракт ещё нет (формула `is_intern`, 119). */
function internOn(e: HeadcountEmployee, d: string): boolean {
  if (!e.internship_started_on || e.internship_started_on > d) return false;
  return !e.employed_since || e.employed_since > d;
}

/** Категория на дату; вызывать только для `countedOn(e, d)`. */
export function categoryOn(e: HeadcountEmployee, d: string): HeadcountCategory {
  if (internOn(e, d)) return "interns";
  const type = e.employment_type;
  if (type === "managing_director") return "managingDirector";
  if (type === "mini_job") return "miniJob";
  const kep = HEADCOUNT_KEP_ROLES.includes(e.job_role ?? "");
  if (type === "part_time") return kep ? "kepPart" : "officePart";
  // full_time, temporary, lent_out, borrowed, unknown — Vollzeit (как Marktzugang).
  return kep ? "kepFull" : "officeFull";
}

function add(counts: HeadcountCounts, cat: HeadcountCategory): void {
  counts[cat] += 1;
  const part = cat === "miniJob" || cat === "kepPart" || cat === "officePart";
  if (part) counts.partTime += 1;
  else counts.fullTime += 1;
  counts.total += 1;
}

/** Состав на дату D. */
export function countOn(employees: readonly HeadcountEmployee[], d: string): HeadcountCounts {
  const counts = zero();
  for (const e of employees) if (countedOn(e, d)) add(counts, categoryOn(e, d));
  return counts;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Отчёт за годы `fromYear…toYear` (включительно) на сегодня `today`.
 * Порядок годов — сверху вниз от раннего к позднему, как на бумаге.
 */
export function buildHeadcount(
  employees: readonly HeadcountEmployee[],
  fromYear: number,
  toYear: number,
  today: string,
): HeadcountReport {
  let firstStart: string | null = null;
  for (const e of employees) {
    const s = startOf(e);
    if (s && (!firstStart || s < firstStart)) firstStart = s;
  }

  const thisMonth = today.slice(0, 7);
  const evaluated: string[] = [];
  const years: HeadcountYear[] = [];
  for (let year = fromYear; year <= toYear; year++) {
    const months: HeadcountCell[] = [];
    for (let m = 1; m <= 12; m++) {
      const ym = `${year}-${pad(m)}`;
      if (ym > thisMonth) {
        months.push(null);
        continue;
      }
      const end = monthEnd(year, m);
      // Месяц целиком до первого приёма — «x», как на листе. Месяц, в котором фирма
      // начала, уже считается (на его последний день человек был).
      if (!firstStart || end < firstStart) {
        months.push("x");
        continue;
      }
      const d = ym === thisMonth ? today : end;
      evaluated.push(d);
      months.push(countOn(employees, d));
    }
    const filled = months.filter((c): c is HeadcountCounts => c !== null && c !== "x");
    const average = filled.length
      ? (Object.fromEntries(
          HEADCOUNT_ROWS.map((r) => [r, round2(filled.reduce((s, c) => s + c[r], 0) / filled.length)]),
        ) as HeadcountCounts)
      : null;
    years.push({ year, months, average });
  }

  return { years, notes: buildNotes(employees, evaluated, fromYear, toYear, today), firstStart, empty: firstStart === null };
}

/**
 * Примечания под таблицей (решение после прогулки, п. 3) — только про людей, которые
 * относятся к периоду: посчитаны хотя бы в одном месяце (или, без даты начала, не
 * ушли до начала периода). Иначе фирма с десятилетним архивом получала бы
 * примечания про тех, кого в таблице нет.
 */
function buildNotes(
  employees: readonly HeadcountEmployee[],
  evaluated: readonly string[],
  fromYear: number,
  toYear: number,
  today: string,
): HeadcountNotes {
  const rangeStart = `${fromYear}-01-01`;
  const rangeEnd = `${toYear}-12-31` < today ? `${toYear}-12-31` : today;
  const notes: HeadcountNotes = { noStartDate: 0, importedDefaultDriver: 0, unknownType: 0, managementWithoutGf: 0, positionChanges: 0 };
  for (const e of employees) {
    if (!startOf(e)) {
      const end = endOf(e);
      if (!end || end >= rangeStart) notes.noStartDate += 1;
      continue;
    }
    const dates = evaluated.filter((d) => countedOn(e, d));
    if (dates.length === 0) continue;
    if (e.imported_default_role && e.job_role === "driver") notes.importedDefaultDriver += 1;
    const type = e.employment_type;
    if ((type === null || type === "unknown") && dates.some((d) => !internOn(e, d))) notes.unknownType += 1;
    if (e.job_role === "management" && type !== "managing_director") notes.managementWithoutGf += 1;
    const since = e.job_role_since;
    if (since && since >= rangeStart && since <= rangeEnd && since > (startOf(e) as string)) notes.positionChanges += 1;
  }
  return notes;
}

/** Годы из адреса: целые, from ≤ to, не дальше 15 лет и не в будущем дальше текущего. */
export function parseHeadcountYears(
  rawFrom: string | null | undefined,
  rawTo: string | null | undefined,
  today: string,
): { from: number; to: number } {
  const current = Number(today.slice(0, 4));
  const num = (raw: string | null | undefined, fallback: number) => {
    const n = Number(raw);
    return Number.isInteger(n) && n >= 2000 && n <= current ? n : fallback;
  };
  let to = num(rawTo, current);
  let from = num(rawFrom, to);
  if (from > to) [from, to] = [to, from];
  if (to - from + 1 > HEADCOUNT_MAX_YEARS) from = to - HEADCOUNT_MAX_YEARS + 1;
  return { from, to };
}
