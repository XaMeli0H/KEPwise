import type { ComplaintKind, ComplaintStatus } from "@/types/database";
import { addWorkingDays, workingDaysBetween } from "@/lib/scheduling/working-days";

export const COMPLAINT_WORKING_DAYS = 3;

type Holidays = ReadonlyMap<string, unknown>;

/** Смещение пояса (мс) в данный момент: местное время минус UTC. */
function offsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Момент 23:59:59 указанной даты в поясе. */
export function endOfDayIn(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, 23, 59, 59);
  let guess = wall - offsetMs(wall, timeZone);
  guess = wall - offsetMs(guess, timeZone);
  return new Date(guess);
}

function dateIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

export function computeDueAt(
  input: { receivedOn: string; kind: ComplaintKind; documentDueAt?: string | null },
  holidays: Holidays,
  timeZone: string,
): { dueAt: string | null; fromDocument: boolean } {
  if (input.documentDueAt) return { dueAt: input.documentDueAt, fromDocument: true };
  if (input.kind === "information") return { dueAt: null, fromDocument: false };
  const day = addWorkingDays(input.receivedOn, COMPLAINT_WORKING_DAYS, holidays);
  return { dueAt: endOfDayIn(day, timeZone).toISOString(), fromDocument: false };
}

function daysBetween(a: string, b: string): number {
  const t = (x: string) => {
    const [y, m, d] = x.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

export type DeadlineTone = "none" | "ok" | "today" | "overdue" | "legacy" | "uncomputed";

/**
 * Состояние срока. `waiting_client` и закрытые срока не имеют; information — тоже.
 * Календарный день срока берём в поясе `timeZone` (по умолчанию Берлин).
 */
export function deadlineState(
  c: { status: ComplaintStatus; kind: ComplaintKind; due_at: string | null; due_legacy: boolean },
  _now: Date,
  today: string,
  holidays: Holidays,
  timeZone = "Europe/Berlin",
): { tone: DeadlineTone; workdaysLeft?: number; daysOverdue?: number } {
  if (c.status !== "open" || c.kind === "information") return { tone: "none" };
  if (c.due_legacy) return { tone: "legacy" };
  if (!c.due_at) return { tone: "uncomputed" };
  const dueDay = dateIn(new Date(c.due_at), timeZone);
  if (dueDay === today) return { tone: "today" };
  if (dueDay < today) {
    return { tone: "overdue", daysOverdue: daysBetween(dueDay, today) };
  }
  return { tone: "ok", workdaysLeft: workingDaysBetween(today, dueDay, holidays) };
}
