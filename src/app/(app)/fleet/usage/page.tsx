// «Использование машин» (Fahrzeugeinsatz) — лист месяца E/W/S по машинам и дням,
// как бумажный «Schlüsselübergabeprotokoll» клиента (спек 2026-10-03, раздел B).
//
// Смотрят — автопарк, планирование туров или «Отчёты»; отмечают — «изменять»
// автопарк или планирование. Сетка стримится через Suspense: KEPgeo — один вызов
// на месяц, и шапка с переключателем месяца не ждёт провайдера.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { canWrite, getSessionContext, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { canExportReports, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { SectionMenu } from "@/components/ui/section-menu";
import { AppIcon } from "@/components/ui/app-icon";
import { resolveMonth, shiftMonth } from "@/lib/fleet-usage/calendar";
import { canEditUsage, canViewUsage, loadUsage } from "@/lib/fleet-usage/load-server";
import { UsageBoard } from "@/components/fleet/usage-board";
import type { SessionContext } from "@/types/database";

// Ответ KEPgeo за месяц бывает долгим (посуточная сводка до 31 дня).
export const maxDuration = 60;

export default async function FleetUsagePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Гард развёрнут в литералы (то же, что canViewUsage): карта qa/map.json снимает
  // модули экрана из вызовов hasModuleAccess в самой странице.
  const canView =
    hasModuleAccess(session, "fleet") || hasModuleAccess(session, "scheduling") || canExportReports(session);
  if (!canView || !canViewUsage(session)) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const today = todayIn(session.organization.timezone);
  const month = resolveMonth((await searchParams).month, today);
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const canNext = next <= shiftMonth(today.slice(0, 7), 1);
  const label = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  // Выгрузка — по тем же правилам, что у остальных выгрузок модуля «Автопарк».
  const canExport =
    !isObserverWithoutSupport(session) && (hasModuleAccess(session, "fleet") || canExportReports(session));
  const exportHref = (format: "xlsx" | "pdf") => `/api/reports/fleet-usage?month=${month}&format=${format}&locale=${locale}`;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t(locale, "fuTitle")}</h1>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">
            {t(locale, "fuLegend")} {t(locale, "fuHint")}
          </p>
        </div>
        {canExport && (
          <SectionMenu
            items={[
              { label: t(locale, "rptDownloadXlsx"), href: exportHref("xlsx"), icon: "download" },
              { label: t(locale, "rptDownloadPdf"), href: exportHref("pdf"), icon: "download" },
            ]}
          />
        )}
      </div>

      <nav className="flex items-center justify-between gap-2 rounded-xl bg-card p-1 shadow-sm" aria-label={label}>
        <Link
          replace
          href={`/fleet/usage?month=${prev}`}
          aria-label={t(locale, "prevMonth")}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-muted"
        >
          <AppIcon name="chevron" className="size-5 rotate-90" />
        </Link>
        <span className="text-sm font-semibold capitalize">{label}</span>
        {canNext ? (
          <Link
            replace
            href={`/fleet/usage?month=${next}`}
            aria-label={t(locale, "nextMonth")}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-muted"
          >
            <AppIcon name="chevron" className="size-5 -rotate-90" />
          </Link>
        ) : (
          <span className="min-h-11 min-w-11" aria-hidden="true" />
        )}
      </nav>

      <Suspense key={month} fallback={<BoardSkeleton />}>
        <UsageSection session={session} month={month} monthLabel={label} />
      </Suspense>
    </div>
  );
}

async function UsageSection({ session, month, monthLabel }: { session: SessionContext; month: string; monthLabel: string }) {
  const data = await loadUsage(session, month);
  return (
    <UsageBoard
      data={data}
      monthLabel={monthLabel}
      canEdit={canEditUsage(session)}
      // Право «изменять» есть, но подписка в режиме чтения — причина в оплате, не в правах.
      subscriptionReadOnly={
        !canWrite(session) && (hasModuleEditRight(session, "fleet") || hasModuleEditRight(session, "scheduling"))
      }
    />
  );
}

function BoardSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" data-kw-loading="part">
      <div className="h-5 w-48 animate-pulse rounded bg-muted/60" />
      <div className="h-64 animate-pulse rounded-xl bg-muted/40" />
    </div>
  );
}
