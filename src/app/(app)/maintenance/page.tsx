import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepairs } from "@/lib/maintenance/query";
import { PeriodFilter } from "@/components/ui/period-filter";
import { isPeriod, periodRange, DEFAULT_PERIOD } from "@/lib/period";
import type { Locale } from "@/lib/i18n/messages";
import type { RepairStatus, RepairSeverity } from "@/types/database";

function statusLabel(s: RepairStatus, locale: Locale) {
  return t(locale, s === "open" ? "repairOpen" : s === "in_progress" ? "repairInProgress" : "repairDone");
}
function statusClass(s: RepairStatus) {
  return s === "done" ? "text-success" : s === "in_progress" ? "text-warning" : "text-muted-foreground";
}
function severityLabel(s: RepairSeverity, locale: Locale) {
  return t(locale, s === "major" ? "repairMajor" : "repairMinor");
}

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

      {repairs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "repairNone")}</p>
      ) : (
        <div className="space-y-2">
          {repairs.map((r) => (
            <Link key={r.id} href={`/maintenance/${r.id}`} className="block rounded-2xl bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="min-w-0">
                  <p className="font-semibold">
                    {r.fleetNumber}{" "}
                    <span className="text-xs font-normal text-muted-foreground">· {r.occurred_on}</span>
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{r.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {severityLabel(r.severity, locale)} ·{" "}
                    <span className={statusClass(r.status)}>{statusLabel(r.status, locale)}</span>
                    {r.under_warranty ? ` · ${t(locale, "repairWarranty")}` : ""}
                  </p>
                </div>
                <p className="shrink-0 pl-2 text-right font-semibold">{r.total.toFixed(0)} €</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
