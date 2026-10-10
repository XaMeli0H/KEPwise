// «Рабочее время» — экран месяца (спек 2026-10-07 § 8): на ПК таблица сотрудники ×
// дни, на телефоне список «имя · часы · статус». Всё про учёт читается одной
// функцией базы (loadWorktimeMonth → worktime_month), клиентом человека.
//
// Переключатель месяца не ждёт данных: таблица стримится через Suspense (как лист
// «Использование машин»), шапка месяца и плашки приходят вместе с ней.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  canEditModule,
  canWrite,
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";
import { resolveMonth } from "@/lib/fleet-usage/calendar";
import { loadWorktimeMonth } from "@/lib/worktime/load-server";
import { filterRows, monthHref, monthWithoutRecords, resolveFilter, type WorktimeFilter } from "@/lib/worktime/board";
import { ExportButton } from "@/components/worktime/export-button";
import { MonthActions } from "@/components/worktime/month-actions";
import { MonthHeader, MonthNav, headerRights } from "@/components/worktime/month-header";
import { MonthBoard } from "@/components/worktime/month-board";
import { MonthList, TrackingOffList } from "@/components/worktime/month-list";

export default async function WorktimePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[]; f?: string | string[] }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Гард литералом: карта qa/map.json снимает модуль экрана из вызова в самой странице.
  if (!hasModuleAccess(session, "worktime")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const today = todayIn(session.organization.timezone);
  const { month: monthParam, f } = await searchParams;
  const month = resolveMonth(typeof monthParam === "string" ? monthParam : undefined, today);
  const filter = resolveFilter(f);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "worktime")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "wtSubtitle")}</p>
      </div>

      <MonthNav month={month} today={today} locale={locale} />

      <Suspense key={month} fallback={<BoardSkeleton />}>
        <WorktimeSection session={session as OrgSessionContext} month={month} filter={filter} locale={locale} />
      </Suspense>
    </div>
  );
}

async function WorktimeSection({
  session,
  month,
  filter,
  locale,
}: {
  session: OrgSessionContext;
  month: string;
  filter: WorktimeFilter;
  locale: Locale;
}) {
  const view = await loadWorktimeMonth(session, month);
  const rights = headerRights(session);
  const canEdit = canEditModule(session, "worktime");
  // Право «изменять» есть, а подписка в режиме чтения — причина в оплате, не в правах.
  const subscriptionReadOnly = !canWrite(session) && hasModuleEditRight(session, "worktime");
  // Дни «aus KEPwise» правятся в Urlaub/Krank. Подсказка «правится там» — тому, кто правда
  // может их править (запись `hr` или `scheduling`); платформа без членства (наблюдатель) их не правит.
  const canEditAbsences =
    !(session.isPlatformAdmin && session.observerMode) && (canEditModule(session, "hr") || canEditModule(session, "scheduling"));
  // Кнопки месяца: без права «изменять» их нет вовсе; подписка в чтении — выключены.
  const editButtons =
    canEdit || subscriptionReadOnly ? (
      <MonthActions
        month={month}
        inMonthIds={[...view.rows, ...view.trackingOff].map((r) => r.employeeId)}
        paidOn={view.paidOn}
        needsReason={view.exportedAt !== null || view.changedAfterExport}
        subscriptionReadOnly={subscriptionReadOnly}
      />
    ) : null;
  // Файл видит каждый, у кого есть раздел; пометку «выгружен» ставит только тот, кто может писать,
  // и не поддержка KEPwise (маска): worktime_mark_exported ей откажет.
  const actions = (
    <>
      {editButtons}
      <ExportButton month={month} mode={canEdit && !view.masked ? "mark" : "download"} />
    </>
  );
  const header = (
    <MonthHeader
      view={view}
      filter={filter}
      locale={locale}
      timezone={session.organization.timezone}
      rights={rights}
      actions={actions}
    />
  );

  // Пусто: в месяце нет ни одного сотрудника — сказать словами, куда идти.
  if (!view.rows.length && !view.trackingOff.length) {
    return (
      <div className="space-y-3">
        {header}
        <div className="rounded-2xl bg-card p-6 text-center shadow-sm">
          <p className="font-medium">{t(locale, "wtEmptyNoEmployees")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {rights.canSeeEmployees ? (
              <>
                {t(locale, "wtEmptyNoEmployeesHint")}{" "}
                <Link href="/employees" className="font-medium text-foreground underline underline-offset-2">
                  {t(locale, "wtToEmployees")}
                </Link>
              </>
            ) : (
              t(locale, "wtEmptyNoEmployeesAsk")
            )}
          </p>
        </div>
      </div>
    );
  }

  const shown = filterRows(view, filter);

  return (
    <div className="space-y-3">
      {header}

      {/* Месяц без записей: одна фраза вместо лавины «рабочий день без часов». */}
      {filter === "all" && monthWithoutRecords(view) && (
        <p className="rounded-2xl bg-card p-4 text-sm shadow-sm">{t(locale, "wtEmptyNoRecords")}</p>
      )}

      {!shown.length ? (
        <div className="rounded-2xl bg-card p-6 text-center shadow-sm">
          <p className="font-medium">{t(locale, "wtEmptyFilter")}</p>
          <Link
            replace
            scroll={false}
            href={monthHref(month)}
            className="mt-1 inline-block text-sm font-medium underline underline-offset-2"
          >
            {t(locale, "wtShowAll")}
          </Link>
        </div>
      ) : filter === "tracking_off" ? (
        <TrackingOffList view={view} />
      ) : (
        <>
          <MonthBoard
            view={view}
            canEdit={canEdit}
            canEditAbsences={canEditAbsences}
            subscriptionReadOnly={subscriptionReadOnly}
            filter={filter}
          />
          <MonthList view={view} filter={filter} />
        </>
      )}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" data-kw-loading="part">
      <div className="flex gap-1.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-6 w-24 animate-pulse rounded-full bg-muted/60" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-xl bg-muted/40" />
    </div>
  );
}
