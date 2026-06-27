import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getVehicleRepairs } from "@/lib/maintenance/query";
import { RepairsList } from "@/components/maintenance/repairs-list";
import { BarChart } from "@/components/ui/bar-chart";
import { PERIODS, DEFAULT_PERIOD, isPeriod, periodRange, type Period } from "@/lib/period";

const PERIOD_LABEL: Record<Period, string> = {
  month: "periodMonth",
  quarter: "periodQuarter",
  year: "periodYear",
  all: "periodAll",
};

export default async function VehicleMaintenancePage({
  params,
  searchParams,
}: {
  params: Promise<{ vehicleId: string }>;
  searchParams: Promise<{ tab?: string; period?: string }>;
}) {
  const { vehicleId } = await params;
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getVehicleRepairs(session.organization.id, vehicleId);
  if (!data) notFound();

  const tab = sp.tab === "stats" ? "stats" : "log";
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;
  const today = new Date().toISOString().slice(0, 10);
  const range = periodRange(period, today);
  const inPeriod = data.rows.filter(
    (r) => !range || (r.occurred_on >= range.from && r.occurred_on <= range.to),
  );
  const total = inPeriod.reduce((s, r) => s + r.total, 0);
  // Сумма ремонтов по месяцам (хронологически) — для графика.
  const byMonth = new Map<string, number>();
  for (const r of inPeriod) {
    const m = r.occurred_on.slice(0, 7);
    byMonth.set(m, (byMonth.get(m) ?? 0) + r.total);
  }
  const chartPoints = [...byMonth.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([m, v]) => ({ label: m.slice(5, 7), value: v }));

  const tabCls = (active: boolean) =>
    `flex-1 rounded-xl px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-4">
      <Link href="/maintenance" className="text-sm text-muted-foreground hover:underline">
        ← {t(locale, "maintenance")}
      </Link>

      <div>
        <h1 className="text-xl font-extrabold tracking-wide">{data.vehicle.plate_number}</h1>
        <p className="text-xs text-muted-foreground">
          {[data.vehicle.make, data.vehicle.model].filter(Boolean).join(" ")} · № {data.vehicle.fleet_number}
        </p>
      </div>

      <div className="flex gap-2">
        <Link href={`/maintenance/vehicle/${vehicleId}`} scroll={false} className={tabCls(tab === "log")}>
          {t(locale, "fuelLog")}
        </Link>
        <Link href={`/maintenance/vehicle/${vehicleId}?tab=stats`} scroll={false} className={tabCls(tab === "stats")}>
          {t(locale, "statistics")}
        </Link>
      </div>

      {tab === "log" ? (
        <>
          <Link
            href={`/maintenance/new?vehicle=${vehicleId}`}
            className="block rounded-2xl bg-accent px-4 py-3 text-center text-sm font-medium text-accent-foreground"
          >
            {t(locale, "repairAdd")}
          </Link>
          {data.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "noRepairs")}</p>
          ) : (
            <RepairsList repairs={data.rows} />
          )}
        </>
      ) : (
        <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {PERIODS.map((p) => {
              const href =
                p === DEFAULT_PERIOD
                  ? `/maintenance/vehicle/${vehicleId}?tab=stats`
                  : `/maintenance/vehicle/${vehicleId}?tab=stats&period=${p}`;
              const active = period === p;
              return (
                <Link
                  key={p}
                  href={href}
                  scroll={false}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
                    active
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  {t(locale, PERIOD_LABEL[p])}
                </Link>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-muted/40 p-3 text-center">
              <p className="text-2xl font-bold tabular-nums">{total.toFixed(0)} €</p>
              <p className="text-xs text-muted-foreground">{t(locale, "repairsTotal")}</p>
            </div>
            <div className="rounded-2xl bg-muted/40 p-3 text-center">
              <p className="text-2xl font-bold tabular-nums">{inPeriod.length}</p>
              <p className="text-xs text-muted-foreground">{t(locale, "repairsCount")}</p>
            </div>
          </div>

          {chartPoints.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "noRepairs")}</p>
          ) : (
            <BarChart points={chartPoints} format={(n) => `${n.toFixed(0)}€`} />
          )}
        </section>
      )}
    </div>
  );
}
