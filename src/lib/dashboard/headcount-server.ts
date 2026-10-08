import "server-only";

import { cache } from "react";
import { ActionError } from "@/lib/actions/action-error";
import { scopeOrgIds } from "@/lib/auth/scope";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { employeesListRight } from "@/lib/personnel/roster-view";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types/database";
import { headcountSeries, type StaffRow } from "./headcount";
import { attentionModule } from "./scoped-reminders";
import { trendMonths, type TrendMonth } from "./months";

export type HeadcountTrend = {
  months: TrendMonth[];
  values: (number | null)[];
  dataStart: string | null;
};

export const loadHeadcountTrend = cache(async (session: SessionContext): Promise<HeadcountTrend> => {
  const organization = session.organization;
  if (!organization) throw new Error("headcount_without_organization");
  // Второй слой: загрузчик не полагается на гард страницы (как loadEmployeeRoster).
  if (!employeesListRight(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const tz = organization.timezone;

  // Активная организация под RLS клиента, а в «Все локации» (07.10) — сумма по
  // депо списка (scopeOrgIds по праву списка: кадры, без кадров — автопарк), так
  // что «сейчас» сходится с плиткой «всего». Переезд переписывает карточку на новое
  // депо — человек не считается дважды. Не отчёт Personalbestand — он считает по
  // договору и требует права выгрузки.
  const orgIds = scopeOrgIds(session, attentionModule(session, "employees"));
  const { data: employees, error } = await readAll((from, to) =>
    supabase
      .from("employees")
      .select("id, employed_since, internship_started_on, created_at, archived_at")
      .in("organization_id", orgIds)
      .order("id")
      .range(from, to),
  );

  // Неполная выборка дала бы заниженную численность без единого признака — лучше упасть.
  if (error) throw new Error(`headcount_read_failed: ${error.message}`);

  const rows: StaffRow[] = employees.map((e) => ({
    employed_since: e.employed_since,
    internship_started_on: e.internship_started_on,
    created_on: dateIn(e.created_at, tz),
    archived_on: e.archived_at ? dateIn(e.archived_at, tz) : null,
  }));
  const months = trendMonths(todayIn(tz));
  return { months, ...headcountSeries(rows, months) };
});
