/**
 * Модель дня и месяца учёта рабочего времени. Чистый модуль: без I/O.
 * Согласован с SQL-функцией worktime_net_minutes (миграция 232).
 */
import { monthBounds } from "@/lib/fleet-usage/calendar";
import type { VacationWeek } from "@/types/database";
import type { DayCode, DayEntry, DayRecord } from "./types";

export type { DayCode, DayEntry, DayRecord } from "./types";

/** § 3.1. "X" сюда не входит: это скрытое маской отсутствие, правил у него нет. */
export const CODE_RULES: Record<
  Exclude<DayCode, "X">,
  { paid: boolean; fullDay: boolean; times: "forbidden" | "worked" | "partial" }
> = {
  K: { paid: true, fullDay: true, times: "worked" },
  U: { paid: true, fullDay: true, times: "forbidden" },
  UU: { paid: false, fullDay: true, times: "forbidden" },
  F: { paid: true, fullDay: true, times: "worked" },
  SA: { paid: false, fullDay: false, times: "partial" },
  SU: { paid: true, fullDay: false, times: "partial" },
  WE: { paid: false, fullDay: true, times: "forbidden" },
  FREI: { paid: false, fullDay: true, times: "forbidden" },
};

/** Dauer дня больше суток быть не может — как в worktime_save_days ('duration_too_long'). */
export const MAX_DAY_MINUTES = 1440;
/** Summe месяца: 31 × 24 ч — как в worktime_save_employee_month ('duration_too_long'). */
export const MAX_MONTH_SUM_MINUTES = 744 * 60;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Чистое время в минутах; null, если нет начала или конца. null-пауза = 0. */
export function netMinutes(
  startsAt: string | null,
  endsAt: string | null,
  pauseMinutes: number | null,
): number | null {
  if (!startsAt || !endsAt) return null;
  const s = toMinutes(startsAt);
  const e = toMinutes(endsAt);
  return e - s + (e < s ? 1440 : 0) - (pauseMinutes ?? 0);
}

export function dayError(
  e: DayEntry,
): "negative_time" | "code_with_times" | "absent_without_code" | null {
  // Скрытое маской отсутствие: что внутри, не знаем, проверять нечего.
  if (e.code === "X") return null;
  // Порядок и условия — как в worktime_save_days (миграция 232): сначала сочетания
  // кода и времени, потом отрицательное время; UI не должен пропускать то, что откажет сервер.
  if (e.code && CODE_RULES[e.code].times === "forbidden" && (e.startsAt || e.endsAt || e.pauseMinutes != null)) {
    return "code_with_times";
  }
  if (e.absentMinutes != null && e.code !== "SA" && e.code !== "SU") return "absent_without_code";
  const net = netMinutes(e.startsAt, e.endsAt, e.pauseMinutes);
  if (net !== null && net < 0) return "negative_time";
  return null;
}

/** Договорные минуты одного рабочего дня: недельные часы ÷ 5 или 6. */
export function dailyContractMinutes(weeklyHours: number | null, week: VacationWeek): number | null {
  if (weeklyHours == null) return null;
  return Math.round((weeklyHours * 60) / (week === "mon_sat" ? 6 : 5));
}

/**
 * Оплачиваемые минуты отсутствия за день. null = не посчитать
 * (нет часов по договору, не указано время SU, скрытое маской отсутствие).
 */
export function absenceMinutes(d: DayRecord, dailyContract: number | null): number | null {
  if (d.code === null) return 0;
  if (d.code === "X") return null;
  const rule = CODE_RULES[d.code];
  if (!rule.paid) return 0;
  if (!rule.fullDay) return d.absentMinutes; // SU
  // Полный оплачиваемый день: с временем (K, F) отсутствие = 0, без — по договору.
  if (rule.times === "worked" && (d.startsAt || d.endsAt)) return 0;
  return dailyContract;
}

export interface MemberInput {
  id: string;
  start: string | null;
  end: string | null;
  tracking: boolean;
  addedManually: boolean;
  hasDays: boolean;
}

/**
 * Кто в таблице месяца (§ 6.1): занятость пересекается с месяцем (независимо от
 * архива), либо есть дни, либо добавлен руками. Без учёта (tracking=false) —
 * отдельно, в trackingOff.
 */
export function monthMembers(
  employees: MemberInput[],
  month: string,
): { included: string[]; trackingOff: string[] } {
  const { first, last } = monthBounds(month);
  const included: string[] = [];
  const trackingOff: string[] = [];
  for (const e of employees) {
    const overlaps = (e.start === null || e.start <= last) && (e.end === null || e.end >= first);
    if (!(overlaps || e.hasDays || e.addedManually)) continue;
    (e.tracking ? included : trackingOff).push(e.id);
  }
  return { included, trackingOff };
}
