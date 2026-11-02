// src/app/(app)/scheduling/page.tsx
import Link from "next/link";
import { todayIn } from "@/lib/i18n/datetime";
import { homePath } from "@/lib/auth/home";
import { canOpenHeadcount } from "@/lib/auth/report-access";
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
import { CalendarSickLeaves } from "@/components/scheduling/calendar-sick-leaves";
import { sickLeavesWithoutScan, type SickLeaveWithCertificates } from "@/components/personnel/sick-leave-section";
import { FocusScreen } from "@/components/ui/focus-screen";
import { SectionMenu } from "@/components/ui/section-menu";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import type { Leave, SickLeave } from "@/types/database";
import { balanceEditable, factYearOf, vacationYearBalance, type VacationLedgerInput } from "@/lib/scheduling/vacation-ledger";
import { loadVacationLedgers } from "@/lib/scheduling/vacation-ledger-server";
import { leaveEmployeeVacation } from "@/lib/scheduling/leave-label";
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
  // Больничный в списке «Вид» (13.10): право то же, что у отпуска (hr|scheduling
  // edit — так же в `addSickLeave` и в RLS). Провайдеру больничные закрыты базой
  // (ст. 9 DSGVO) — пункта у него нет, иначе он обещал бы отказ.
  const canEditSick = canEdit && !session.isPlatformAdmin;
  const addSick = showAddLeave && canEditSick;
  // Карточка сотрудника открыта админу, «Персоналу» и «Автопарку» (см.
  // employees/[id]/page.tsx). Диспетчеру с одним «Планированием» — нет: ссылки
  // на карточку ему не показываем, больничный он правит под календарём.
  const cardAccess = isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet");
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

  const vacationWeek = session.company?.vacation_week ?? session.organization.vacation_week;
  const federalState = resolveFederalState(session.organization, session.company);
  const tz = session.organization.timezone;

  type EmployeeRow = {
    id: string;
    full_name: string;
    created_at: string;
    vacation_days_per_year: number | null;
    internship_started_on: string | null;
    vacation_prorated: boolean;
    employed_since: string | null;
    employed_until: string | null;
  };
  const employeesP = supabase
    .from("employees")
    // Только id и имя: строки уходят пропсами в клиентские компоненты, то есть
    // в RSC-payload страницы. С select("*") туда попадали бы и кадровые номера
    // с реквизитами — их видел бы диспетчер, которому карточка сотрудника закрыта.
    // Плюс поля отпускного расчёта: остаток считаем здесь, а наружу отдаём
    // только число — кадровые номера и реквизиты в payload по-прежнему не едут.
    .select("id, full_name, created_at, vacation_days_per_year, vacation_prorated, employed_since, internship_started_on, employed_until")
    .eq("organization_id", orgId)
    .order("full_name");
  // Страницами: из этой же выборки считается остаток отпуска, и обрезание на
  // тысяче завышало его — система разрешала отгулять лишнее. Выборка полная
  // (все виды, без фильтра дат) — поэтому гроссбух берёт отпуска из неё.
  const leavesP = readAll<Leave>((from, to) =>
    supabase.from("leaves").select("*").eq("organization_id", orgId).order("starts_on").order("id").range(from, to),
  );
  // Отпуск по годам с переносом (спек 01.10) — в той же волне: как только есть
  // сотрудники и отпуска, догружаются строки лет, пока идут больничные.
  // Сбой — без остатка в списке и без подсказки «за свой счёт»: молчание
  // честнее остатка без части отпусков.
  const ledgersP = Promise.all([employeesP, leavesP])
    .then(([emp, lv]) => {
      if (lv.error) throw new Error(`leaves: ${lv.error.message}`);
      return loadVacationLedgers(
        supabase,
        { id: orgId, timezone: tz, vacation_week: vacationWeek, federal_state: federalState },
        (emp.data as EmployeeRow[] | null) ?? [],
        { leaves: lv.data },
      );
    })
    .catch((err) => {
      console.error("scheduling: vacation ledger", err);
      return new Map<string, VacationLedgerInput>();
    });
  const [{ data: employees }, { data: leaves }, { data: sick }, ledgers] = await Promise.all([
    employeesP,
    leavesP,
    readAll((from, to) =>
      supabase
        .from("sick_leaves")
        // Сканы вложением (186; без права RLS отдаёт []): по ним экран
        // добавления говорит «у человека уже есть больничный без скана».
        .select("*, certificates:sick_leave_certificates(id, file_path, kind, created_at)")
        .eq("organization_id", orgId)
        .order("starts_on")
        .order("id")
        .range(from, to),
    ),
    ledgersP,
  ]);

  const locale = resolveLocale(session.profile?.locale);

  const rows = (employees as EmployeeRow[] | null) ?? [];
  const nameById = new Map(rows.map((e) => [e.id, e.full_name]));

  // Остаток на текущий год — тот же расчёт, что в карточке сотрудника.
  // Год — по поясу фирмы: в новогоднюю ночь UTC ещё в прошлом году, и остаток
  // показывался декабрьский при январском календаре на том же экране.
  const thisYear = Number(todayIn(session.organization.timezone).slice(0, 4));
  // Праздники земли локации (148): год назад и вперёд — отпуска через Новый год и годовой план.
  const holidayMap = holidaysBetween(thisYear - 1, thisYear + 1, federalState);
  // Землю задаёт тот, кому открыты «Локации»; остальным — к кому идти.
  const canSetState = isAdmin(session) || canEditModule(session, "depots");
  const holidayIsos = [...holidayMap.keys()];
  const empList = rows.map((e) => {
    const ledger = ledgers.get(e.id);
    return {
      id: e.id,
      full_name: e.full_name,
      // Дата ухода — для предупреждения «отпуск выходит за увольнение».
      employedUntil: e.employed_until,
      ...leaveEmployeeVacation(
        ledger ? vacationYearBalance(ledger, thisYear) : null,
        ledger ? vacationYearBalance(ledger, thisYear + 1) : null,
        // Стажёр без договора / договор с будущего года: «ab Vertrag», не «noch 0».
        // Ушёл в этом году (дата позади): «bei Austritt offen», не «noch N Tage».
        {
          notYet: ledger ? !balanceEditable(ledger.baseYear, thisYear) : false,
          exited: ledger ? factYearOf(ledger, todayIn(tz)).exit != null : false,
        },
      ),
    };
  });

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
    const sickToday = todayIn(tz);
    const withoutScan: Record<string, { id: string; label: string }[]> = {};
    if (addSick) {
      const byEmployee = new Map<string, SickLeaveWithCertificates[]>();
      for (const s of (sick as SickLeaveWithCertificates[] | null) ?? []) {
        byEmployee.set(s.employee_id, [...(byEmployee.get(s.employee_id) ?? []), { ...s, certificates: s.certificates ?? [] }]);
      }
      for (const [employeeId, list] of byEmployee) {
        const open = sickLeavesWithoutScan(list, sickToday, tz, locale);
        if (open.length > 0) withoutScan[employeeId] = open;
      }
    }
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
          sick={addSick ? { orgId, withoutScan, cardAccess } : undefined}
        />
      </FocusScreen>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "calendarNav")}</h1>
        <SectionMenu
          items={[
            ...(canEdit ? [{ label: t(locale, "addLeave"), href: "/scheduling?add=1", icon: "plus" as const }] : []),
            { label: t(locale, "exportExcel"), href: "/api/scheduling/export", icon: "excel" as const },
            { label: t(locale, "exportPdf"), href: "/api/scheduling/export?format=pdf", icon: "pdf" as const },
            { label: t(locale, "exportOpen"), href: "/api/scheduling/export?format=pdf&view=1", icon: "file" as const, newTab: true },
            // «Численность персонала» (24.10, решение владельца): календарь отсутствий — про людей,
            // и отчёт о людях здесь логичнее листа машин. «Использование машин» остаётся в
            // «Автопарке», «Tourenplanung» и «Отчётах».
            ...(canOpenHeadcount(session) ? [{ label: t(locale, "rptHeadcountExport"), href: "/reports/headcount", icon: "users" as const }] : []),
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
      {canEditSick && (
        <CalendarSickLeaves
          leaves={(sick as SickLeave[] | null) ?? []}
          nameById={nameById}
          today={todayIn(tz)}
          locale={locale}
          cardAccess={cardAccess}
        />
      )}
    </div>
  );
}
