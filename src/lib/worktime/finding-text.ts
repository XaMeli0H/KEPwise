// src/lib/worktime/finding-text.ts — замечание проверки (checks.ts, view.ts) → ключ
// словаря и готовые к подстановке параметры.
//
// Чистый модуль без словаря: его берут и клиентские компоненты (FindingsText), и
// сервер. Перевод делает вызывающий: `tf(key, params)` из useI18n или
// `tFormat(locale, key, params)`. Минуты здесь уже «h:mm», центы — «12,82 €», даты —
// «05.10.2026», так что в тексте не остаётся сырых чисел.
import { intlLocale } from "@/lib/i18n/datetime";
import type { Finding, FindingCode } from "./checks";
import { formatMinutes } from "./parse";

export interface FindingMessage {
  key: string;
  params: Record<string, string | number>;
}

/** Все ключи, которыми говорит каждый код (сторож в тесте сверяет их со словарём). */
export const FINDING_KEYS: Record<FindingCode, readonly string[]> = {
  "D-DAUER": ["wtFindingDDauer"],
  "D-DAUER-MONTH": ["wtFindingDDauerMonth", "wtFindingDDauerMonthLess"],
  "D-PART": ["wtFindingDPart"],
  "D-CODE": ["wtFindingDCode"],
  "D-10H": ["wtFindingD10h"],
  "D-8H": ["wtFindingD8h"],
  "D-BREAK": ["wtFindingDBreak"],
  "D-REST": ["wtFindingDRest"],
  "D-SUNDAY": ["wtFindingDSunday", "wtFindingDSundayHoliday"],
  "D-EMPTY": ["wtFindingDEmpty"],
  "D-WE": ["wtFindingDWe"],
  "D-ABS": [
    "wtFindingDAbsWorkVacation",
    "wtFindingDAbsWorkSick",
    "wtFindingDAbsWorkUnpaid",
    "wtFindingDAbsWorkOther",
    "wtFindingDAbsCode",
  ],
  "D-OUT": ["wtFindingDOut"],
  "D-LATE": ["wtFindingDLate"],
  "M-SUM": ["wtFindingMSum"],
  "M-MILO": ["wtFindingMMiloGross", "wtFindingMMiloMonthly", "wtFindingMMiloRate"],
  "M-AVG6": ["wtFindingMAvg6", "wtFindingMAvg6Forecast"],
  "M-MINIJOB": ["wtFindingMMinijob"],
  "M-PAYDATE": ["wtFindingMPaydate"],
  "M-TYPE": ["wtFindingMType"],
};

const ABS_WORK_KEY: Record<string, string> = {
  vacation: "wtFindingDAbsWorkVacation",
  sick: "wtFindingDAbsWorkSick",
  unpaid: "wtFindingDAbsWorkUnpaid",
  other: "wtFindingDAbsWorkOther",
};

/** Центы → «12,82 €» в формате языка интерфейса. null — «—». */
export function formatCents(cents: number | null | undefined, locale: string): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "—";
  return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** «2026-10-05» → «05.10.2026» (дата без пояса: арифметика в UTC). */
export function formatIsoDate(iso: string, locale: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(d);
}

/** «2026-10-05» → «05.10.» — короткая дата перед текстом замечания по дню. */
export function shortDay(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const hm = (v: unknown): string => {
  const n = num(v);
  return n === null ? "—" : formatMinutes(n);
};

/** Замечание → ключ и параметры. Неизвестный вариант кода — основной ключ кода. */
export function findingMessage(f: Finding, locale: string): FindingMessage {
  const p = f.params ?? {};
  switch (f.code) {
    case "D-DAUER":
      return { key: "wtFindingDDauer", params: { written: hm(p.writtenMinutes), net: hm(p.netMinutes) } };
    case "D-DAUER-MONTH": {
      // delta = Dauer − время по Beginn/Ende. Больше — похоже, Dauer считает с паузой;
      // меньше — паузой это не объяснить, говорим как есть.
      const delta = num(p.deltaMinutes);
      return delta !== null && delta < 0
        ? { key: "wtFindingDDauerMonthLess", params: { delta: formatMinutes(-delta) } }
        : { key: "wtFindingDDauerMonth", params: { delta: hm(p.deltaMinutes) } };
    }
    case "D-PART":
      return { key: "wtFindingDPart", params: {} };
    case "D-CODE":
      return { key: "wtFindingDCode", params: { code: str(p.code) } };
    case "D-10H":
      return { key: "wtFindingD10h", params: { net: hm(p.netMinutes) } };
    case "D-8H":
      return { key: "wtFindingD8h", params: { net: hm(p.netMinutes) } };
    case "D-BREAK":
      return {
        key: "wtFindingDBreak",
        params: { pause: num(p.pauseMinutes) ?? 0, net: hm(p.netMinutes), required: num(p.requiredMinutes) ?? 0 },
      };
    case "D-REST":
      return { key: "wtFindingDRest", params: { rest: hm(p.restMinutes) } };
    case "D-SUNDAY":
      return { key: p.kind === "holiday" ? "wtFindingDSundayHoliday" : "wtFindingDSunday", params: {} };
    case "D-EMPTY":
      return { key: "wtFindingDEmpty", params: {} };
    case "D-WE":
      return { key: "wtFindingDWe", params: {} };
    case "D-ABS":
      if (p.reason === "code_without_record") return { key: "wtFindingDAbsCode", params: { code: str(p.code) } };
      return { key: ABS_WORK_KEY[str(p.kind)] ?? "wtFindingDAbsWorkOther", params: {} };
    case "D-OUT":
      return { key: "wtFindingDOut", params: {} };
    case "D-LATE":
      return { key: "wtFindingDLate", params: { n: num(p.daysLate) ?? 0 } };
    case "M-SUM":
      return { key: "wtFindingMSum", params: { written: hm(p.writtenTotal), rows: hm(p.rowsTotal) } };
    case "M-MILO": {
      const wage = formatCents(num(p.wageCents), locale);
      // Ставка ниже минималки: недостачи без брутто не посчитать (shortfallCents null).
      if (p.basis === "hourly") return { key: "wtFindingMMiloRate", params: { rate: formatCents(num(p.rateCents), locale), wage } };
      return {
        key: p.basis === "monthly" ? "wtFindingMMiloMonthly" : "wtFindingMMiloGross",
        params: { amount: formatCents(num(p.shortfallCents), locale), wage },
      };
    }
    case "M-AVG6":
      return f.severity === "E"
        ? { key: "wtFindingMAvg6", params: { avg: hm(p.avgMinutes) } }
        : { key: "wtFindingMAvg6Forecast", params: { avg: hm(p.avgMinutes), n: num(p.months) ?? 0 } };
    case "M-MINIJOB":
      return {
        key: "wtFindingMMinijob",
        params: { earnings: formatCents(num(p.earningsCents), locale), limit: formatCents(num(p.limitCents), locale) },
      };
    case "M-PAYDATE":
      return {
        key: "wtFindingMPaydate",
        params: {
          paidOn: p.paidOn ? formatIsoDate(str(p.paidOn), locale) : "—",
          deadline: p.deadline ? formatIsoDate(str(p.deadline), locale) : "—",
        },
      };
    case "M-TYPE":
      return { key: "wtFindingMType", params: {} };
  }
}

const SEVERITY_RANK: Record<Finding["severity"], number> = { E: 0, W: 1, I: 2 };

/** Замечания по важности: нарушения, потом предупреждения, потом сведения; внутри — по дате. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.date ?? "").localeCompare(b.date ?? ""),
  );
}
