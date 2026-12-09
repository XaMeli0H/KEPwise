// Находка «пробег за месяц» (правило K) по шагам: показания → план → факт, и полоска дней.
//
// Зачем (Sigma, 09.12, решение №627): отрезок считается не по месяцу, а между двумя
// показаниями одометра (28.10–01.12 при месяце 01.11–30.11), и одной строкой это читали
// десять минут. Полоска показывает рядом месяц находки и дни между показаниями, а дни без
// плана выделены и названы.
import { sourceLabelKey } from "./odometer-journal";
import { addDays } from "./period";

/** День полоски: `weekday` 0 = понедельник … 6 = воскресенье, `reading` — день показания одометра. */
export type KmStripDay = { day: string; weekday: number; inSpan: boolean; inMonth: boolean; gap: boolean; repair: boolean; off: boolean; reading: boolean };

export type KmSpanView = {
  lines: { key: string; values: Record<string, string> }[];
  strip: KmStripDay[];
};

type Fmt = { num: (value: number, digits?: number) => string; date: (iso: string) => string; label: (key: string) => string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Предел полоски: показания лежат не дальше недели за границами месяца, больше — мусор. */
const MAX_STRIP_DAYS = 62;

function n(value: unknown): number {
  const x = typeof value === "number" ? value : Number(value);
  return Number.isFinite(x) ? x : Number.NaN;
}

function s(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Вид по шагам — только у месячной находки, которая объясняет себя сама (показания с
 * источниками и рабочие дни, с 11.11). У прежних — null: карточка оставит прежнюю строку.
 */
export function kmSpanView(
  f: { rule: string; period_from: string | null; period_to: string | null; details: Record<string, unknown> | null },
  fmt: Fmt,
): KmSpanView | null {
  const d = f.details ?? {};
  if (f.rule !== "K") return null;
  const fromDay = s(d.fromDay);
  const toDay = s(d.toDay);
  const fromSource = s(d.fromSource);
  const toSource = s(d.toSource);
  const workdays = n(d.workdays);
  if (!DAY.test(fromDay) || !DAY.test(toDay) || !fromSource || !toSource || !Number.isFinite(workdays)) return null;
  if (!f.period_from || !f.period_to || toDay < fromDay) return null;

  const gaps = s(d.gapDays).split(",").filter((x) => DAY.test(x));
  const gapSet = new Set(gaps);
  // Дни ремонта без плана — отдельно от «дыр» (№641): плана в них и не должно быть.
  const repairs = s(d.repairDays).split(",").filter((x) => DAY.test(x));
  const repairSet = new Set(repairs);
  // Выходные отрезка — из находки (неделя локации и праздники); у находок до 10.12 поля нет —
  // тогда суббота и воскресенье.
  const offSet = typeof d.offDays === "string"
    ? new Set(d.offDays.split(",").filter((x) => DAY.test(x)))
    : null;
  const first = fromDay < f.period_from ? fromDay : f.period_from;
  const last = toDay > f.period_to ? toDay : f.period_to;
  const strip: KmStripDay[] = [];
  for (let day = first; day <= last && strip.length < MAX_STRIP_DAYS; day = addDays(day, 1)) {
    strip.push({
      day,
      weekday: (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7,
      reading: day === fromDay || day === toDay,
      inSpan: day >= fromDay && day <= toDay,
      inMonth: day >= (f.period_from as string) && day <= (f.period_to as string),
      gap: gapSet.has(day),
      repair: repairSet.has(day),
      off: day >= fromDay && day <= toDay && !gapSet.has(day) && !repairSet.has(day)
        && (offSet ? offSet.has(day) : isWeekend(day)),
    });
  }
  const span = strip.filter((x) => x.inSpan).length;

  const lines: KmSpanView["lines"] = [
    {
      key: "auditKmLineReadings",
      values: {
        from: fmt.date(fromDay), to: fmt.date(toDay),
        fromSource: fmt.label(sourceLabelKey(fromSource)), toSource: fmt.label(sourceLabelKey(toSource)),
        fromKm: fmt.num(n(d.fromKm)), toKm: fmt.num(n(d.toKm)), span: String(span),
      },
    },
    {
      key: "auditKmLinePlan",
      values: { expected: fmt.num(n(d.expectedKm)), days: String(n(d.days)), workdays: String(workdays), drivers: String(n(d.drivers)) },
    },
  ];
  if (gaps.length > 0) lines.push({ key: "auditKmLineGaps", values: { list: gaps.map(fmt.date).join(", ") } });
  if (repairs.length > 0) lines.push({ key: "auditKmLineRepair", values: { list: repairRanges(repairs, fmt.date) } });
  lines.push({ key: "auditKmLineFact", values: { km: fmt.num(n(d.km)) } });
  return { lines, strip };
}

/**
 * Дни ремонта одной строкой: подряд идущие рабочие дни — диапазоном «29.10–03.11».
 * Подряд — если между ними нет ни одного рабочего дня вне списка: выходные не рвут ремонт.
 */
function repairRanges(days: readonly string[], date: (iso: string) => string): string {
  const out: string[] = [];
  let start = days[0];
  let prev = days[0];
  const flush = () => out.push(start === prev ? date(start) : `${date(start)}–${date(prev)}`);
  for (const day of days.slice(1)) {
    let next = addDays(prev, 1);
    // Через субботу и воскресенье: рабочая неделя локации здесь не известна, а будний
    // день вне списка — это точно не ремонт (он был бы в списке или в плане).
    while (next < day && isWeekend(next)) next = addDays(next, 1);
    if (next === day) {
      prev = day;
      continue;
    }
    flush();
    start = day;
    prev = day;
  }
  flush();
  return out.join(", ");
}

function isWeekend(day: string): boolean {
  const w = new Date(`${day}T12:00:00Z`).getUTCDay();
  return w === 0 || w === 6;
}
