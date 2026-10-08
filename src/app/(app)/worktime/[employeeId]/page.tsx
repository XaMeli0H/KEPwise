// «Рабочее время» — сотрудник за месяц (спек 2026-10-07 § 6.2, § 8): дни месяца
// строками ввода, итоги и минимум, оплата, «учёт не ведётся», журнал. Всё читается
// одной функцией базы (loadWorktimeEmployee → worktime_employee_month) клиентом
// человека: у бухгалтера с одним правом `worktime` прямой select по employees пуст.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ScrollToHash } from "@/components/ui/scroll-to-hash";
import { AppIcon } from "@/components/ui/app-icon";
import { EmployeeMonth } from "@/components/worktime/employee-month";
import { headerRights, monthLabel } from "@/components/worktime/month-header";
import { ActionError } from "@/lib/actions/action-error";
import { homePath } from "@/lib/auth/home";
import {
  canEditModule,
  canWrite,
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { monthBounds, resolveMonth, shiftMonth } from "@/lib/fleet-usage/calendar";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { employeeHref } from "@/lib/worktime/board";
import { loadWorktimeEmployee } from "@/lib/worktime/load-server";
import type { WorktimeEmployeeView } from "@/lib/worktime/view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const navLink = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-muted";

export default async function WorktimeEmployeePage({
  params,
  searchParams,
}: {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Гард литералом: карта qa/map.json снимает модуль экрана из вызова в самой странице.
  if (!hasModuleAccess(session, "worktime")) redirect(homePath(session));

  const [{ employeeId }, { month: monthParam }] = await Promise.all([params, searchParams]);
  if (!UUID_RE.test(employeeId)) notFound();

  const org = session as OrgSessionContext;
  const locale = resolveLocale(session.profile?.locale);
  const today = todayIn(session.organization.timezone);
  const month = resolveMonth(typeof monthParam === "string" ? monthParam : undefined, today);

  let view: WorktimeEmployeeView;
  try {
    view = await loadWorktimeEmployee(org, employeeId, month);
  } catch (e) {
    // Сотрудника нет в организации (или удалён) — функция базы отвечает not_found.
    if (e instanceof ActionError && e.digest === "errRecordGone") notFound();
    throw e;
  }

  const row = view.row;
  const canEdit = canEditModule(session, "worktime");
  const subscriptionReadOnly = !canWrite(session) && hasModuleEditRight(session, "worktime");
  // Дни «aus KEPwise» правятся в Urlaub/Krank. Подсказка «правится там» — тому, кто правда
  // может их править (запись `hr` или `scheduling`); платформа без членства (наблюдатель) их не правит.
  const canEditAbsences =
    !(session.isPlatformAdmin && session.observerMode) && (canEditModule(session, "hr") || canEditModule(session, "scheduling"));
  // «Убрать из месяца» — только если в месяце он лишь потому, что добавлен руками.
  const { first, last } = monthBounds(month);
  const overlaps = (row.range.start === null || row.range.start <= last) && (row.range.end === null || row.range.end >= first);
  const onlyManual = row.addedManually && Object.keys(row.days).length === 0 && !overlaps;

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const canNext = next <= shiftMonth(today.slice(0, 7), 1);
  const label = monthLabel(month, locale);

  return (
    <div className="space-y-3">
      <ScrollToHash />
      <div>
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
          {row.name}
          {/* Уволенного за прошлый месяц ещё учитывают — но видно, что он в архиве. */}
          {row.archived && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {t(locale, "wtAddArchived")}
            </span>
          )}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {[
            row.code ? tFormat(locale, "wtPersNr", { code: row.code }) : null,
            row.weeklyHours === null
              ? t(locale, "wtWeeklyHoursMissing")
              : tFormat(locale, "wtWeeklyHours", {
                  h: new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(row.weeklyHours),
                }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <nav className="flex items-center justify-between gap-2 rounded-xl bg-card p-1 shadow-sm" aria-label={label}>
        <Link replace scroll={false} href={employeeHref(employeeId, prev)} aria-label={t(locale, "prevMonth")} className={navLink}>
          <AppIcon name="chevron" className="size-5 rotate-90" />
        </Link>
        <span className="text-sm font-semibold">{label}</span>
        {canNext ? (
          <Link replace scroll={false} href={employeeHref(employeeId, next)} aria-label={t(locale, "nextMonth")} className={navLink}>
            <AppIcon name="chevron" className="size-5 -rotate-90" />
          </Link>
        ) : (
          <span className="min-h-11 min-w-11" aria-hidden="true" />
        )}
      </nav>

      <EmployeeMonth
        key={month}
        view={view}
        canEdit={canEdit}
        subscriptionReadOnly={subscriptionReadOnly}
        timezone={session.organization.timezone}
        onlyManual={onlyManual}
        canSetState={headerRights(org).canSetState}
        canEditAbsences={canEditAbsences}
      />
    </div>
  );
}
