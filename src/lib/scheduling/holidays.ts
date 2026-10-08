// src/lib/scheduling/holidays.ts
// Праздники Германии по землям (148). Чистая логика: даты считаются, не
// хранятся. Праздник — не рабочий день, из отпуска он не списывается (§ 3
// BUrlG считает отпуск в Werktagen — «все дни, кроме воскресений и праздников»).
//
// Источник правил — Feiertagsgesetze земель. Спорные региональные дни
// (Mariä Himmelfahrt в католических общинах Баварии, Augsburger Friedensfest,
// Fronleichnam в отдельных общинах Саксонии и Тюрингии) НЕ включены: они
// действуют не во всей земле, и списать лишний день хуже, чем не списать.
import type { FederalState } from "@/types/database";

export type HolidayKey =
  | "newYear" | "epiphany" | "womensDay" | "goodFriday" | "easterMonday" | "labourDay"
  | "ascension" | "whitMonday" | "corpusChristi" | "assumption" | "childrensDay"
  | "germanUnity" | "reformation" | "allSaints" | "repentance" | "christmas1" | "christmas2";

/** Ключ словаря для подписи праздника. */
export const HOLIDAY_LABEL_KEY: Record<HolidayKey, string> = {
  newYear: "holidayNewYear",
  epiphany: "holidayEpiphany",
  womensDay: "holidayWomensDay",
  goodFriday: "holidayGoodFriday",
  easterMonday: "holidayEasterMonday",
  labourDay: "holidayLabourDay",
  ascension: "holidayAscension",
  whitMonday: "holidayWhitMonday",
  corpusChristi: "holidayCorpusChristi",
  assumption: "holidayAssumption",
  childrensDay: "holidayChildrensDay",
  germanUnity: "holidayGermanUnity",
  reformation: "holidayReformation",
  allSaints: "holidayAllSaints",
  repentance: "holidayRepentance",
  christmas1: "holidayChristmas1",
  christmas2: "holidayChristmas2",
};

/** Ключ словаря для названия земли. */
export const FEDERAL_STATE_LABEL_KEY: Record<FederalState, string> = {
  BW: "stateBW", BY: "stateBY", BE: "stateBE", BB: "stateBB", HB: "stateHB", HH: "stateHH",
  HE: "stateHE", MV: "stateMV", NI: "stateNI", NW: "stateNW", RP: "stateRP", SL: "stateSL",
  SN: "stateSN", ST: "stateST", SH: "stateSH", TH: "stateTH",
};

// Праздники, которые есть не во всех землях.
const REGIONAL: Partial<Record<HolidayKey, FederalState[]>> = {
  epiphany: ["BW", "BY", "ST"],
  womensDay: ["BE", "MV"],
  corpusChristi: ["BW", "BY", "HE", "NW", "RP", "SL"],
  assumption: ["SL"],
  childrensDay: ["TH"],
  reformation: ["BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH"],
  allSaints: ["BW", "BY", "NW", "RP", "SL"],
  repentance: ["SN"],
};

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function addDays(y: number, m: number, d: number, n: number): string {
  const t = new Date(Date.UTC(y, m - 1, d) + n * 86_400_000);
  return t.toISOString().slice(0, 10);
}

/** Пасхальное воскресенье по григорианскому календарю (алгоритм Мееуса). */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

/** Buß- und Bettag — среда перед 23 ноября. */
function repentanceDay(year: number): string {
  const nov23 = new Date(Date.UTC(year, 10, 23));
  const back = ((nov23.getUTCDay() - 3 + 7) % 7) || 7; // от 1 до 7 дней назад
  return addDays(year, 11, 23, -back);
}

/** Праздники одного года в одной земле: ISO-дата → ключ. */
export function publicHolidays(year: number, state: FederalState): Map<string, HolidayKey> {
  const { month, day } = easterSunday(year);
  const easter = (n: number) => addDays(year, month, day, n);
  const all: [HolidayKey, string][] = [
    ["newYear", iso(year, 1, 1)],
    ["epiphany", iso(year, 1, 6)],
    ["womensDay", iso(year, 3, 8)],
    ["goodFriday", easter(-2)],
    ["easterMonday", easter(1)],
    ["labourDay", iso(year, 5, 1)],
    ["ascension", easter(39)],
    ["whitMonday", easter(50)],
    ["corpusChristi", easter(60)],
    ["assumption", iso(year, 8, 15)],
    ["childrensDay", iso(year, 9, 20)],
    ["germanUnity", iso(year, 10, 3)],
    ["reformation", iso(year, 10, 31)],
    ["allSaints", iso(year, 11, 1)],
    ["repentance", repentanceDay(year)],
    ["christmas1", iso(year, 12, 25)],
    ["christmas2", iso(year, 12, 26)],
  ];
  const out = new Map<string, HolidayKey>();
  for (const [key, date] of all) {
    const only = REGIONAL[key];
    if (only && !only.includes(state)) continue;
    out.set(date, key);
  }
  return out;
}

/** Праздники нескольких лет подряд — для отпусков через Новый год и годового плана. */
export function holidaysBetween(fromYear: number, toYear: number, state: FederalState | null | undefined): Map<string, HolidayKey> {
  const out = new Map<string, HolidayKey>();
  if (!state) return out;
  for (let y = fromYear; y <= toYear; y++) for (const [d, k] of publicHolidays(y, state)) out.set(d, k);
  return out;
}

/** Земля для расчёта: своя у локации, иначе земля компании, иначе ничего. */
export function resolveFederalState(
  location: { federal_state?: string | null } | null | undefined,
  company: { federal_state?: string | null } | null | undefined,
): FederalState | null {
  const v = location?.federal_state ?? company?.federal_state ?? null;
  return isFederalState(v) ? v : null;
}

/** Для клиентских компонентов: ISO-дата → ключ подписи (сериализуемо). */
export function holidayLabels(map: ReadonlyMap<string, HolidayKey>): Record<string, string> {
  return Object.fromEntries([...map].map(([d, k]) => [d, HOLIDAY_LABEL_KEY[k]]));
}

export function isFederalState(v: unknown): v is FederalState {
  return typeof v === "string" && v in FEDERAL_STATE_LABEL_KEY;
}

/**
 * Праздники по депо («Все локации», 07.10): у каждого депо своя земля
 * (`resolveFederalState`: своя, иначе компании). Только депо из `orgIds`, в их
 * порядке; депо без земли — пустая карта (праздников не знаем, как и в одной локации).
 */
export function holidaysByOrg(
  orgIds: readonly string[],
  depots: readonly { id: string; federal_state?: string | null }[],
  company: { federal_state?: string | null } | null | undefined,
  fromYear: number,
  toYear: number,
): Map<string, Map<string, HolidayKey>> {
  const byId = new Map(depots.map((d) => [d.id, d]));
  return new Map(orgIds.map((id) => [id, holidaysBetween(fromYear, toYear, resolveFederalState(byId.get(id), company))]));
}
