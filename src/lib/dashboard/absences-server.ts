// Загрузчики дашборда «Сотрудники»: «Отсутствуют по дням» и «Ближайшие праздники».
//
// «Все локации» (07.10): депо — ТОЛЬКО из scopeOrgIds по тому же праву, что у
// списка (кадры, без кадров — автопарк: `attentionModule`), так что график считает
// ровно людей списка, а больничные депо вне отбора не читаются вовсе. Праздники —
// по земле депо человека (своя у депо, иначе компании); праздник не во всех депо
// не делает день нерабочим, а называется с их именами. День рождения ведёт в депо
// человека. Провайдер больничных не читает никогда — ни в одной локации.
import "server-only";

import { cache } from "react";
import { ActionError } from "@/lib/actions/action-error";
import { isAllScope, scopeOrgIds } from "@/lib/auth/scope";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { leaveKind } from "@/lib/personnel/absence-history";
import { employeesListRight } from "@/lib/personnel/roster-view";
import { holidaysBetween, holidaysByOrg, resolveFederalState } from "@/lib/scheduling/holidays";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/tourenplanung/week";
import type { SessionContext } from "@/types/database";
import { dailyAbsences, staffDepots, type AbsenceDay, type AbsenceRow } from "./absences";
import { attentionModule } from "./scoped-reminders";
import { upcomingAcrossDepots, upcomingForState, type UpcomingEvent } from "./upcoming";

/** Окно графика «Отсутствуют по дням»: сегодня и ещё 13 дней. */
const WINDOW_DAYS = 14;

export type AbsenceDaily = {
  days: AbsenceDay[];
  /** true — больничных не видим (провайдер): слоя на графике нет. */
  sickHidden: boolean;
  /** В окне есть больничный без даты окончания — сноска под графиком. */
  openSick: boolean;
};

type Loaded = {
  today: string;
  /** Депо выборки: обычный режим — [активная]; «Все локации» — scopeOrgIds списка. */
  orgIds: string[];
  rows: AbsenceRow[];
  sickHidden: boolean;
  /** Все карточки, включая архив: archived_on — дата архива в поясе фирмы. */
  employees: { id: string; full_name: string; birth_date: string | null; archived_on: string | null; orgId: string }[];
};

// Одна выборка на оба виджета: график и «Ближайшие праздники» (дни рождения
// активных) не должны платить базе дважды.
const loadAbsenceRows = cache(async (session: SessionContext): Promise<Loaded> => {
  const organization = session.organization;
  if (!organization) throw new Error("absences_without_organization");
  // Второй слой: загрузчик не полагается на гард страницы (как loadEmployeeRoster).
  if (!employeesListRight(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  // Те же депо, что у списка (loadEmployeeRoster): числа графика сходятся со списком.
  const orgIds = scopeOrgIds(session, attentionModule(session, "employees"));
  const today = todayIn(organization.timezone);
  const last = addDays(today, WINDOW_DAYS - 1);
  // Провайдер больничных не видит никогда — выборку даже не начинаем.
  const sickHidden = session.isPlatformAdmin;

  // Только записи, задевающие окно [today, last].
  const [leaves, sick, employees] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("leaves")
        .select("employee_id, leave_type, starts_on, ends_on")
        .in("organization_id", orgIds)
        .lte("starts_on", last)
        .gte("ends_on", today)
        .order("id")
        .range(from, to),
    ),
    sickHidden
      ? Promise.resolve({ data: [] as { employee_id: string; starts_on: string; ends_on: string | null }[], error: null })
      : readAll((from, to) =>
          supabase
            .from("sick_leaves")
            .select("employee_id, starts_on, ends_on")
            .in("organization_id", orgIds)
            .lte("starts_on", last)
            .or(`ends_on.is.null,ends_on.gte.${today}`)
            .order("id")
            .range(from, to),
        ),
    // Все карточки, включая архив: дата архива снимает ушедших с графика
    // (dailyAbsences); дни рождения в «Ближайших праздниках» — только активных.
    readAll((from, to) =>
      supabase
        .from("employees")
        .select("id, full_name, birth_date, archived_at, organization_id")
        .in("organization_id", orgIds)
        .order("id")
        .range(from, to),
    ),
  ]);

  // Неполная выборка дала бы заниженные числа без единого признака — лучше упасть.
  if (leaves.error) throw new Error(`absences_leaves_failed: ${leaves.error.message}`);
  if (sick.error) throw new Error(`absences_sick_failed: ${sick.error.message}`);
  if (employees.error) throw new Error(`absences_employees_failed: ${employees.error.message}`);

  const rows: AbsenceRow[] = [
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
  // Дата архива — в поясе фирмы, как у численности (headcount-server).
  const people = employees.data.map((e) => ({
    id: e.id,
    full_name: e.full_name,
    birth_date: e.birth_date,
    archived_on: e.archived_at ? dateIn(e.archived_at, organization.timezone) : null,
    orgId: e.organization_id,
  }));
  return { today, orgIds, rows, sickHidden, employees: people };
});

/** «Отсутствуют по дням»: разные люди на каждый день окна, стопкой по видам. */
export const loadAbsenceDaily = cache(async (session: SessionContext): Promise<AbsenceDaily> => {
  const { today, orgIds, rows, sickHidden, employees } = await loadAbsenceRows(session);
  // Неделя и праздники — как в карточке сотрудника (одна настройка на компанию).
  const week = session.company?.vacation_week ?? session.organization!.vacation_week;
  const year = Number(today.slice(0, 4));
  // Окно может перейти через Новый год.
  if (isAllScope(session)) {
    const byOrg = holidaysByOrg(orgIds, session.depots, session.company, year, year + 1);
    const { days, openSick } = dailyAbsences(rows, employees, today, {
      days: WINDOW_DAYS,
      week,
      holidays: new Map(),
      holidaysByOrg: byOrg,
    });
    return { days, sickHidden, openSick };
  }
  const state = resolveFederalState(session.organization, session.company);
  const holidays = holidaysBetween(year, year + 1, state);
  const { days, openSick } = dailyAbsences(rows, employees, today, { days: WINDOW_DAYS, week, holidays });
  return { days, sickHidden, openSick };
});

export type UpcomingResult = {
  events: UpcomingEvent[];
  /** Земли нет ни у одного депо — праздников не знаем вовсе. */
  stateMissing: boolean;
  /** «Все локации»: депо без земли, когда у других она есть — их праздников нет. */
  missingOrgs: string[];
};

/**
 * «Ближайшие праздники»: праздники земли депо и дни рождения активных на 30 дней.
 * Людей берёт из общей выборки отсутствий (cache) — второго похода в базу нет.
 */
export const loadUpcomingEvents = cache(
  async (session: SessionContext): Promise<UpcomingResult> => {
    // Свой гард, хотя loadAbsenceRows его повторяет: загрузчик не полагается на соседа.
    if (!employeesListRight(session)) throw new ActionError("Forbidden");
    const { today, orgIds, employees } = await loadAbsenceRows(session);
    if (isAllScope(session)) {
      // Депо — те же, что у графика: где есть люди в штате (staffDepots).
      const year = Number(today.slice(0, 4));
      const byOrg = holidaysByOrg(orgIds, session.depots, session.company, year, year + 1);
      const depotById = new Map(session.depots.map((d) => [d.id, d]));
      const missing = orgIds.filter((id) => resolveFederalState(depotById.get(id), session.company) === null);
      const birthdays = employees
        .filter((e) => e.archived_on === null)
        .map((e) => ({ id: e.id, name: e.full_name, birth_date: e.birth_date, orgId: e.orgId }));
      return upcomingAcrossDepots(byOrg, staffDepots(employees, today, byOrg), missing, birthdays, today);
    }
    // Земля — как в карточке сотрудника и в графике отсутствий.
    const state = resolveFederalState(session.organization, session.company);
    const birthdays = employees.filter((e) => e.archived_on === null).map((e) => ({ id: e.id, name: e.full_name, birth_date: e.birth_date }));
    return { ...upcomingForState(state, birthdays, today), missingOrgs: [] };
  },
);
