// src/lib/warenschaden/reminders.ts — строки колокольчика по Warenschaden (чистая часть).
// Срок поиска: «сегодня» — жёлтая, просрочено — красная, пока требование `open`.
// «Подвести итог месяца» (спек, п. 6): за прошлый месяц — каждый день, пока не внесено
// «оплачено фирмой», если в нём были требования; за текущий — только в последний рабочий
// день, если требования есть. Месяц — по `received_on`, как во вкладке «Месяц».
import type { Reminder } from "@/lib/reminders/query";
import type { WarenschadenStatus } from "@/types/database";
import { searchState } from "./deadline";
import { isLastWorkingDayOfMonth } from "./stats";

export type WarenschadenDueRow = {
  id: string;
  parcel_number: string;
  driver_id: string | null;
  status: WarenschadenStatus;
  search_due_at: string | null;
};

export type WarenschadenReminderInput = {
  /** Открытые требования со сроком до конца сегодняшнего дня. */
  due: readonly WarenschadenDueRow[];
  today: string;
  holidays: ReadonlyMap<string, unknown>;
  timeZone: string;
  /** Имена водителей (функцией базы, право claims); нет имени — «—». */
  names: ReadonlyMap<string, string>;
  /** Месяцы «YYYY-MM», в которых есть требования с `received_on`. */
  claimMonths: ReadonlySet<string>;
  /** Месяцы «YYYY-MM», за которые внесено «оплачено фирмой» (`warenschaden_months`). */
  paidMonths: ReadonlySet<string>;
};

/** Прошлый месяц «YYYY-MM» к дню «YYYY-MM-DD». */
export function previousMonth(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Может ли день оказаться последним рабочим: праздники и выходные сдвигают его назад
 * не больше чем на неделю. Вне окна движок не читает землю фирмы ради праздников.
 */
export function mayBeLastWorkingDay(today: string): boolean {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Number(today.slice(8, 10)) > lastDay - 7;
}

function monthItem(month: string): Reminder {
  return {
    key: `warenschaden-month-${month}`,
    category: "warenschaden",
    title: "",
    titleKey: "uhbMonthPaid",
    detail: "",
    detailKey: "uhbMonthCloseDetail",
    detailParams: { month: { month } },
    href: `/warenschaden?tab=month&month=${month}`,
    severity: "yellow",
    actionRequired: true,
  };
}

export function warenschadenReminderItems(input: WarenschadenReminderInput): Reminder[] {
  const out: Reminder[] = [];
  for (const c of input.due) {
    const { tone } = searchState(c, input.today, input.holidays, input.timeZone);
    if (tone !== "today" && tone !== "overdue") continue;
    out.push({
      key: `warenschaden-${c.id}`,
      category: "warenschaden",
      title: c.parcel_number,
      detail: "",
      detailKey: tone === "today" ? "uhbDueTodayDetail" : "uhbOverdueDetail",
      detailParams: {
        parcel: c.parcel_number,
        driver: (c.driver_id && input.names.get(c.driver_id)) || "—",
      },
      href: `/warenschaden/${c.id}`,
      severity: tone === "today" ? "yellow" : "red",
      actionRequired: true,
    });
  }

  const prev = previousMonth(input.today);
  if (input.claimMonths.has(prev) && !input.paidMonths.has(prev)) out.push(monthItem(prev));
  const current = input.today.slice(0, 7);
  if (
    input.claimMonths.has(current) &&
    !input.paidMonths.has(current) &&
    isLastWorkingDayOfMonth(input.today, input.holidays)
  ) {
    out.push(monthItem(current));
  }
  return out;
}
