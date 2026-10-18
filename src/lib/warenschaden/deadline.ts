import type { WarenschadenStatus } from "@/types/database";
import { addWorkingDays, workingDaysBetween } from "@/lib/scheduling/working-days";
import { endOfDayIn } from "@/lib/complaints/deadline";

/** Столько рабочих дней у депо на поиск посылки после прихода бумаги. */
export const SEARCH_WORKING_DAYS = 3;

type Holidays = ReadonlyMap<string, unknown>;

/** Конец срока поиска: 23:59:59 последнего дня в поясе фирмы (ISO). */
export function searchDueAt(receivedOn: string, holidays: Holidays, timeZone: string): string {
  return endOfDayIn(addWorkingDays(receivedOn, SEARCH_WORKING_DAYS, holidays), timeZone).toISOString();
}

function dateIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

function daysBetween(a: string, b: string): number {
  const t = (x: string) => {
    const [y, m, d] = x.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/** Срок есть только у `open`: у остальных поиск закончен или ещё не начался. */
export function searchState(
  c: { status: WarenschadenStatus; search_due_at: string | null },
  today: string,
  holidays: Holidays,
  timeZone: string,
): { tone: "none" | "ok" | "today" | "overdue"; workdaysLeft?: number; daysOverdue?: number } {
  if (c.status !== "open" || !c.search_due_at) return { tone: "none" };
  const dueDay = dateIn(new Date(c.search_due_at), timeZone);
  if (dueDay === today) return { tone: "today" };
  if (dueDay < today) return { tone: "overdue", daysOverdue: daysBetween(dueDay, today) };
  return { tone: "ok", workdaysLeft: workingDaysBetween(today, dueDay, holidays) };
}
