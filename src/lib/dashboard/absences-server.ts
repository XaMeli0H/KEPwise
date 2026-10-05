import "server-only";

import { cache } from "react";
import { ActionError } from "@/lib/actions/action-error";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { leaveKind } from "@/lib/personnel/absence-history";
import { employeesListRight } from "@/lib/personnel/roster-view";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types/database";
import { absenceSeries, clipAtArchive, type AbsenceRow } from "./absences";
import { trendMonths, type TrendMonth } from "./months";
import { upcomingForState, type UpcomingEvent } from "./upcoming";

export type AbsenceTrend = {
  months: TrendMonth[];
  vacation: number[];
  /** null — больничных не видим (провайдер): слоя на графике нет. */
  sick: number[] | null;
  other: number[];
};

type Loaded = {
  today: string;
  months: TrendMonth[];
  rows: AbsenceRow[];
  sickHidden: boolean;
  employees: { id: string; full_name: string; birth_date: string | null }[];
};

// Одна выборка на оба виджета: график и «Ближайшие праздники» (дни рождения
// активных) не должны платить базе дважды.
const loadAbsenceRows = cache(async (session: SessionContext): Promise<Loaded> => {
  const organization = session.organization;
  if (!organization) throw new Error("absences_without_organization");
  // Второй слой: загрузчик не полагается на гард страницы (как loadEmployeeRoster).
  if (!employeesListRight(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const orgId = organization.id;
  const today = todayIn(organization.timezone);
  const months = trendMonths(today);
  const windowStart = months[0].start;
  // Провайдер больничных не видит никогда — выборку даже не начинаем.
  const sickHidden = session.isPlatformAdmin;

  const [leaves, sick, employees] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("leaves")
        .select("employee_id, leave_type, starts_on, ends_on")
        .eq("organization_id", orgId)
        .gte("ends_on", windowStart)
        .order("id")
        .range(from, to),
    ),
    sickHidden
      ? Promise.resolve({ data: [] as { employee_id: string; starts_on: string; ends_on: string | null }[], error: null })
      : readAll((from, to) =>
          supabase
            .from("sick_leaves")
            .select("employee_id, starts_on, ends_on")
            .eq("organization_id", orgId)
            .or(`ends_on.is.null,ends_on.gte.${windowStart}`)
            .order("id")
            .range(from, to),
        ),
    // Все карточки, включая архив: дата архива обрезает отсутствия ушедших
    // (clipAtArchive); дни рождения в «Ближайших праздниках» — только активных.
    readAll((from, to) =>
      supabase
        .from("employees")
        .select("id, full_name, birth_date, archived_at")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
  ]);

  // Неполная выборка дала бы заниженные дни без единого признака — лучше упасть.
  if (leaves.error) throw new Error(`absences_leaves_failed: ${leaves.error.message}`);
  if (sick.error) throw new Error(`absences_sick_failed: ${sick.error.message}`);
  if (employees.error) throw new Error(`absences_employees_failed: ${employees.error.message}`);

  // Дата архива — в поясе фирмы, как у численности (headcount-server).
  const archivedOn = new Map(
    employees.data.filter((e) => e.archived_at).map((e) => [e.id, dateIn(e.archived_at as string, organization.timezone)]),
  );
  const raw: AbsenceRow[] = [
    ...leaves.data.map((l) => ({
      employee_id: l.employee_id,
      kind: leaveKind(l.leave_type),
      starts_on: l.starts_on,
      ends_on: l.ends_on,
    })),
    ...sick.data.map((s) => ({
      employee_id: s.employee_id,
      kind: "sick" as const,
      starts_on: s.starts_on,
      ends_on: s.ends_on,
    })),
  ];
  const rows = clipAtArchive(raw, archivedOn);
  const active = employees.data.filter((e) => !e.archived_at);
  return { today, months, rows, sickHidden, employees: active };
});

export const loadAbsenceTrend = cache(async (session: SessionContext): Promise<AbsenceTrend> => {
  const { today, months, rows, sickHidden } = await loadAbsenceRows(session);
  // Неделя и праздники — как в карточке сотрудника (одна настройка на компанию).
  const week = session.company?.vacation_week ?? session.organization!.vacation_week;
  const state = resolveFederalState(session.organization, session.company);
  const year = Number(today.slice(0, 4));
  const holidays = new Set(holidaysBetween(year - 1, year, state).keys());
  const s = absenceSeries(rows, months, week, holidays);
  return { months, vacation: s.vacation, sick: sickHidden ? null : s.sick, other: s.other };
});

/**
 * «Ближайшие праздники»: праздники земли депо и дни рождения активных на 30 дней.
 * Людей берёт из общей выборки отсутствий (cache) — второго похода в базу нет.
 */
export const loadUpcomingEvents = cache(
  async (session: SessionContext): Promise<{ events: UpcomingEvent[]; stateMissing: boolean }> => {
    // Свой гард, хотя loadAbsenceRows его повторяет: загрузчик не полагается на соседа.
    if (!employeesListRight(session)) throw new ActionError("Forbidden");
    const { today, employees } = await loadAbsenceRows(session);
    // Земля — как в карточке сотрудника и в графике отсутствий.
    const state = resolveFederalState(session.organization, session.company);
    const birthdays = employees.map((e) => ({ id: e.id, name: e.full_name, birth_date: e.birth_date }));
    return upcomingForState(state, birthdays, today);
  },
);
