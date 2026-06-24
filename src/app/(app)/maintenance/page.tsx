import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepairs } from "@/lib/maintenance/query";
import { RepairsList } from "@/components/maintenance/repairs-list";
import { PeriodFilter } from "@/components/ui/period-filter";
import { isPeriod, periodRange, DEFAULT_PERIOD } from "@/lib/period";

export default async function MaintenancePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);

  const sp = await searchParams;
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;
  const today = new Date().toISOString().slice(0, 10);
  const repairs = await getRepairs(session.organization.id, periodRange(period, today));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "maintenance")}</h1>
        <div className="flex gap-2">
          <a href="/api/maintenance/export" className="rounded-xl border border-border bg-card px-3 py-2 text-sm">
            {t(locale, "exportExcel")}
          </a>
          <Link href="/maintenance/new" className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground">
            {t(locale, "repairAdd")}
          </Link>
        </div>
      </div>

      <PeriodFilter basePath="/maintenance" current={period} locale={locale} />

      <RepairsList repairs={repairs} />
    </div>
  );
}
