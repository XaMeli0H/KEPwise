// src/app/(app)/scheduling/page.tsx
import Link from "next/link";
import { todayIn } from "@/lib/i18n/datetime";
import { homePath } from "@/lib/auth/home";
import { safeNextPath } from "@/lib/auth/safe-next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import {
  type AbsencePeriod,
  absentEmployeesInRange,
} from "@/lib/scheduling/absence";
import { MonthAbsenceCalendar } from "@/components/scheduling/month-absence-calendar";
import { YearPlanGrid } from "@/components/scheduling/year-plan-grid";
import { LeaveManager } from "@/components/scheduling/leave-manager";
import { FocusScreen } from "@/components/ui/focus-screen";
import { SectionMenu } from "@/components/ui/section-menu";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import type { Leave, SickLeave } from "@/types/database";
import { vacationBase } from "@/lib/personnel/internship";
import { remainingVacation, type VacationLeaveLite } from "@/lib/scheduling/vacation";
import { weekWorkdays } from "@/lib/scheduling/week-workdays";
import { holidayLabels, holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
function iso(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86400000);
}

export default async function SchedulingPage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string; emp?: string; back?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const sp = await searchParams;
  const canEdit = canEditModule(session, "scheduling") || canEditModule(session, "hr");
  const showAddLeave = canEdit && sp.add === "1";
  const canSeeCalendar = isAdmin(session) || hasModuleAccess(session, "scheduling");
  // Экран «Добавить отсутствие» открыт и кадровику без планирования (ночной
  // аудит 27.09, S1-M3): запись отпуска ему разрешают и действие (addLeave:
  // scheduling|hr edit), и RLS таблицы leaves, а остаток отпуска живёт в его же
  // карточке сотрудника. Раньше пункт меню вёл сюда, и страница молча уводила
  // на главную. Сам календарь по-прежнему только для права «Планирование».
  if (!canSeeCalendar && !showAddLeave) {
    redirect(homePath(session));
  }
  const filterEmp = sp.emp ?? "";
  // Из карточки сотрудника («⋯ → Добавить отсутствие») после записи возвращаемся в неё.
  // Без календаря возвращаться в /scheduling некуда — только к сотрудникам.
  const returnTo = safeNextPath(sp.back, canSeeCalendar ? "/scheduling" : "/employees");

  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: employees }, { data: leaves }, { data: sick }] = await Promise.all([
    // Только id и имя: строки уходят пропсами в клиентские компоненты, то есть
    // в RSC-payload страницы. С select("*") туда попадали бы и кадровые номера
    // с реквизитами — их видел бы диспетчер, которому карточка сотрудника закрыта.
    // Плюс поля отпускного расчёта: остаток считаем здесь, а наружу отдаём
    // только число — кадровые номера и реквизиты в payload по-прежнему не едут.
    supabase
      .from("employees")
      .select("id, full_name, vacation_days_per_year, vacation_days_adjustment, vacation_adjustment_year, vacation_prorated, employed_since, internship_started_on, employed_until")
      .eq("organization_id", orgId)
      .order("full_name"),
    // Страницами: из этой же выборки считается остаток отпуска, и обрезание на
    // тысяче завышало его — система разрешала отгулять лишнее.
    readAll((from, to) =>
      supabase.from("leaves").select("*").eq("organization_id", orgId).order("starts_on").order("id").range(from, to),
    ),
    readAll((from, to) =>
      supabase.from("sick_leaves").select("*").eq("organization_id", orgId).order("starts_on").order("id").range(from, to),
    ),
  ]);

  const locale = resolveLocale(session.profile?.locale);

  type EmployeeRow = {
    id: string;
    full_name: string;
    vacation_days_per_year: number | null;
    vacation_days_adjustment: number;
    vacation_adjustment_year: number | null;
    internship_started_on: string | null;
    vacation_prorated: boolean;
    employed_since: string | null;
    employed_until: string | null;
  };
  const rows = (employees as EmployeeRow[] | null) ?? [];
  const nameById = new Map(rows.map((e) => [e.id, e.full_name]));

  // Остаток на текущий год — тот же расчёт, что в карточке сотрудника.
  // Год — по поясу фирмы: в новогоднюю ночь UTC ещё в прошлом году, и остаток
  // показывался декабрьский при январском календаре на том же экране.
  const thisYear = Number(todayIn(session.organization.timezone).slice(0, 4));
  const vacationWeek = session.company?.vacation_week ?? session.organization.vacation_week;
  // Праздники земли локации (148): год назад и вперёд — отпуска через Новый год и годовой план.
  const federalState = resolveFederalState(session.organization, session.company);
  const holidayMap = holidaysBetween(thisYear - 1, thisYear + 1, federalState);
  // Землю задаёт тот, кому открыты «Локации»; остальным — к кому идти.
  const canSetState = isAdmin(session) || canEditModule(session, "depots");
  const holidayIsos = [...holidayMap.keys()];
  const leavesByEmployee = new Map<string, VacationLeaveLite[]>();
  for (const l of (leaves as Leave[] | null) ?? []) {
    const list = leavesByEmployee.get(l.employee_id) ?? [];
    list.push(l);
    leavesByEmployee.set(l.employee_id, list);
  }
  const empList = rows.map((e) => ({
    id: e.id,
    full_name: e.full_name,
    // Дата ухода — для предупреждения «отпуск выходит за увольнение».
    employedUntil: e.employed_until,
    remaining: remainingVacation(
      e.vacation_days_per_year,
      leavesByEmployee.get(e.id) ?? [],
      thisYear,
      {
        week: vacationWeek,
        holidays: holidayMap,
        employedSince: e.employed_since,
        employedUntil: e.employed_until,
        // Стажёру без контракта отпуск не начисляем — как в карточке (119).
        contractSince: vacationBase(e),
        adjustment: e.vacation_days_adjustment,
        adjustmentYear: e.vacation_adjustment_year,
        prorated: e.vacation_prorated,
      },
    ),
  }));

  const absences: AbsencePeriod[] = [
    ...((leaves as Leave[] | null) ?? []).map((l) => ({
      employee_id: l.employee_id,
      starts_on: l.starts_on,
      ends_on: l.ends_on,
    })),
    ...((sick as SickLeave[] | null) ?? []).map((s) => ({
      employee_id: s.employee_id,
      starts_on: s.starts_on,
      ends_on: s.ends_on,
    })),
  ];

  // Дата в поясе фирмы, представленная как UTC-полночь: дальше getUTC* отдают
  // календарные значения ЭТОГО дня, а не UTC-вчера в понедельник ночью.
  const today = new Date(`${todayIn(session.organization.timezone)}T00:00:00Z`);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  // Monday of the current calendar week, so "this/next week" mean Mon–Sun.
  const monday = addDays(today, -(((today.getUTCDay() + 6) % 7)));

  // Сколько РАБОЧИХ дней недели человек отсутствует — по правилам отпуска фирмы
  // (пн–пт или пн–сб, без праздников земли), а не по семи календарным (OPS L17).
  function weekPeople(from: Date): { id: string; name: string; days: number }[] {
    const counts = new Map<string, number>();
    for (const d of weekWorkdays(iso(from), vacationWeek, holidayMap)) {
      for (const id of absentEmployeesInRange(absences, d, d)) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([id, days]) => ({ id, name: nameById.get(id) ?? id, days }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  const thisWeek = weekPeople(monday);
  const nextWeek = weekPeople(addDays(monday, 7));

  function weekBlock(
    titleKey: string,
    people: { id: string; name: string; days: number }[],
  ) {
    return (
      <div className="flex-1 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, titleKey)}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {people.length === 0
            ? t(locale, "nobodyAbsent")
            : tFormat(locale, "absentCount", { n: people.length })}
        </p>
        {people.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-sm">
            {people.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2">
                <span>{p.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {p.days} {t(locale, "daysShort")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  // Добавление отсутствия — отдельным экраном, а не формой над календарём:
  // «Сохранить» возвращает к календарю, где отпуск уже отрисован.
  if (showAddLeave) {
    return (
      <FocusScreen
        title={t(locale, "addLeave")}
      >
        <LeaveManager
          employees={empList}
          leaves={(leaves as Leave[] | null) ?? []}
          locale={locale}
          vacationWeek={vacationWeek}
          holidays={holidayIsos}
          showAddForm
          showList={false}
          filterEmployeeId={filterEmp}
          returnTo={returnTo}
        />
      </FocusScreen>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "calendarNav")}</h1>
        <SectionMenu
          items={[
            ...(canEdit ? [{ label: t(locale, "addLeave"), href: "/scheduling?add=1", icon: "plus" as const }] : []),
            { label: t(locale, "exportExcel"), href: "/api/scheduling/export", icon: "chart" as const },
          ]}
        />
      </div>

      {/* Больничные провайдеру не видны (миграция 038, ст. 9 DSGVO). Без этой
          строки календарь у него выглядел бы полным, а дни болезни просто
          отсутствовали — и по такому календарю ставили бы людей на туры. */}
      {session.isPlatformAdmin && (
        <p className="rounded-2xl bg-card p-3 text-xs text-muted-foreground shadow-sm">
          {t(locale, "sickProviderBlocked")}
        </p>
      )}

      {/* Земля не задана (148): праздники считаются рабочими днями и тихо
          списываются с отпуска. Молчание здесь занижает остаток. */}
      {!federalState && (
        <p className="rounded-2xl bg-card p-3 text-xs text-muted-foreground shadow-sm">
          {t(locale, "holidaysNoState")}{" "}
          {canSetState ? (
            <Link href="/settings/depots" className="font-medium text-foreground underline underline-offset-2">
              {t(locale, "holidaysNoStateSet")}
            </Link>
          ) : (
            t(locale, "holidaysNoStateAsk")
          )}
        </p>
      )}

      <div className="flex gap-3">
        {weekBlock("thisWeek", thisWeek)}
        {weekBlock("nextWeek", nextWeek)}
      </div>
      <MonthAbsenceCalendar
        initialYear={y}
        initialMonth={m}
        todayIso={iso(today)}
        absences={absences}
        employees={empList}
        vacationWeek={vacationWeek}
        holidays={holidayLabels(holidayMap)}
        locale={locale}
      />
      <YearPlanGrid
        employees={empList}
        absences={absences}
        locale={locale}
        vacationWeek={vacationWeek}
        holidays={holidayIsos}
        initialYear={y}
        todayYear={y}
        todayMonth={m}
      />
      <LeaveManager
        employees={empList}
        leaves={(leaves as Leave[] | null) ?? []}
        locale={locale}
        vacationWeek={vacationWeek}
        holidays={holidayIsos}
        showAddForm={false}
        filterEmployeeId={filterEmp}
        canEdit={canEdit}
      />
    </div>
  );
}
