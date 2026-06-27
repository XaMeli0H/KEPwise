import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getVehicleFuelHistory } from "@/lib/fuel/query";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { FuelEntryForm } from "@/components/fuel/fuel-entry-form";
import { FuelHistoryRow } from "@/components/fuel/fuel-history-row";
import { FuelChart } from "@/components/fuel/fuel-chart";
import { PERIODS, DEFAULT_PERIOD, isPeriod, periodRange, type Period } from "@/lib/period";

const PERIOD_LABEL: Record<Period, string> = {
  month: "periodMonth",
  quarter: "periodQuarter",
  year: "periodYear",
  all: "periodAll",
};

export default async function VehicleFuelPage({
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
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getVehicleFuelHistory(session.organization.id, vehicleId);
  if (!data) notFound();

  const fuelType = data.vehicle.fuel_type ?? "diesel";
  const per100 = t(locale, fuelUnitKeys(fuelType).per100);
  const tab = sp.tab === "stats" ? "stats" : "log";
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;

  // Статистика за период: считаем по уже вычисленным помесячным lPer100.
  const today = new Date().toISOString().slice(0, 10);
  const range = periodRange(period, today);
  const inPeriod = data.rows.filter(
    (r) =>
      r.lPer100 != null &&
      (!range || (r.periodMonth >= range.from && r.periodMonth <= range.to)),
  );
  const avg = inPeriod.length
    ? inPeriod.reduce((s, r) => s + (r.lPer100 ?? 0), 0) / inPeriod.length
    : null;
  // График — в хронологическом порядке (data.rows идёт от новых к старым).
  const chartPoints = [...inPeriod].reverse().map((r) => ({
    label: r.periodMonth.slice(5, 7), // MM
    value: r.lPer100 as number,
    anomaly: r.anomaly,
  }));

  const tabCls = (active: boolean) =>
    `flex-1 rounded-xl px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold tracking-wide">{data.vehicle.plate_number}</h1>
        <p className="text-xs text-muted-foreground">
          {[data.vehicle.make, data.vehicle.model].filter(Boolean).join(" ")} · № {data.vehicle.fleet_number}
        </p>
      </div>

      <div className="flex gap-2">
        <Link href={`/fuel/${vehicleId}`} scroll={false} className={tabCls(tab === "log")}>
          {t(locale, "fuelLog")}
        </Link>
        <Link href={`/fuel/${vehicleId}?tab=stats`} scroll={false} className={tabCls(tab === "stats")}>
          {t(locale, "statistics")}
        </Link>
      </div>

      {tab === "log" ? (
        <>
          <FuelEntryForm
            vehicleId={vehicleId}
            previousOdometer={data.previousOdometer}
            fuelType={fuelType}
          />

          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium">{t(locale, "fuelHistory")}</p>
            {data.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
            ) : (
              <div className="space-y-2">
                {data.rows.map((r) => (
                  <FuelHistoryRow key={r.id} row={r} fuelType={fuelType} />
                ))}
              </div>
            )}
          </section>
        </>
      ) : (
        <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {PERIODS.map((p) => {
              const href =
                p === DEFAULT_PERIOD
                  ? `/fuel/${vehicleId}?tab=stats`
                  : `/fuel/${vehicleId}?tab=stats&period=${p}`;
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

          <div className="rounded-2xl bg-muted/40 p-4 text-center">
            <p className="text-3xl font-bold tabular-nums">
              {avg != null ? avg.toFixed(1) : "—"}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(locale, "fuelAvg")} · {per100}
            </p>
          </div>

          {chartPoints.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
          ) : (
            <FuelChart points={chartPoints} />
          )}
        </section>
      )}
    </div>
  );
}
