import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { getVehicleFuelHistory } from "@/lib/fuel/query";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { FuelEntryForm } from "@/components/fuel/fuel-entry-form";
import { FuelHistoryRow } from "@/components/fuel/fuel-history-row";
import { FuelChart } from "@/components/fuel/fuel-chart";
import { StatTable } from "@/components/ui/stat-table";
import { PERIODS, DEFAULT_PERIOD, isPeriod, periodRange, monthLabel, type Period } from "@/lib/period";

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
  searchParams: Promise<{ tab?: string; period?: string; year?: string }>;
}) {
  const { vehicleId } = await params;
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const data = await getVehicleFuelHistory(session.organization.id, vehicleId);
  if (!data) notFound();

  const fuelType = data.vehicle.fuel_type ?? "diesel";
  const per100 = t(locale, fuelUnitKeys(fuelType).per100);
  const canEdit = canEditModule(session, "fuel");
  const tab = sp.tab === "stats" ? "stats" : "log";
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;

  // Статистика за период. «Всё» — браузер по годам (12 столбцов/год + стрелки ◂▸).
  const today = new Date().toISOString().slice(0, 10);
  const dataYears = [...new Set(data.rows.map((r) => Number(r.periodMonth.slice(0, 4))))].sort(
    (a, b) => a - b,
  );
  const minYear = dataYears[0] ?? Number(today.slice(0, 4));
  const maxYear = dataYears[dataYears.length - 1] ?? Number(today.slice(0, 4));
  const reqYear = Number(sp.year);
  const year =
    period === "all"
      ? Math.min(maxYear, Math.max(minYear, Number.isFinite(reqYear) ? reqYear : maxYear))
      : null;
  const range =
    period === "all"
      ? year != null
        ? { from: `${year}-01-01`, to: `${year}-12-31` }
        : null
      : periodRange(period, today);
  const inPeriod = data.rows.filter(
    (r) =>
      r.lPer100 != null &&
      (!range || (r.periodMonth >= range.from && r.periodMonth <= range.to)),
  );
  const avg = inPeriod.length
    ? inPeriod.reduce((s, r) => s + (r.lPer100 ?? 0), 0) / inPeriod.length
    : null;
  // График и таблица — хронологически (data.rows идёт от новых к старым).
  const asc = [...inPeriod].reverse();
  const chartPoints = asc.map((r) => ({
    label: r.periodMonth.slice(5, 7), // MM
    value: r.lPer100 as number,
    anomaly: r.anomaly,
  }));
  const tableAsc = asc.map((r, i) => ({
    label: monthLabel(r.periodMonth.slice(0, 7), locale),
    value: r.lPer100 as number,
    delta: i > 0 ? (r.lPer100 as number) - (asc[i - 1].lPer100 as number) : null,
  }));
  const fuelTable = [...tableAsc].reverse(); // в таблице — новые сверху

  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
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
          {canEdit && (
            <FuelEntryForm
              vehicleId={vehicleId}
              previousOdometer={data.previousOdometer}
              fuelType={fuelType}
            />
          )}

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

          {period === "all" && year != null && (
            <div className="flex items-center justify-center gap-6">
              <Link
                href={`/fuel/${vehicleId}?tab=stats&period=all&year=${year - 1}`}
                scroll={false}
                aria-label="‹"
                className={`rounded-lg px-3 py-1 text-lg leading-none ${year <= minYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
              >
                ‹
              </Link>
              <span className="min-w-12 text-center text-sm font-bold tabular-nums">{year}</span>
              <Link
                href={`/fuel/${vehicleId}?tab=stats&period=all&year=${year + 1}`}
                scroll={false}
                aria-label="›"
                className={`rounded-lg px-3 py-1 text-lg leading-none ${year >= maxYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
              >
                ›
              </Link>
            </div>
          )}

          {chartPoints.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
          ) : (
            <>
              <div className="flex items-baseline justify-between">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  {t(locale, "fuelAvg")}
                </p>
                <p className="text-lg font-bold tabular-nums">
                  {avg != null ? formatNumber(avg, locale, 1) : "—"}{" "}
                  <span className="text-xs font-normal text-muted-foreground">{per100}</span>
                </p>
              </div>
              <FuelChart points={chartPoints} locale={locale} />
              <StatTable
                rows={fuelTable}
                valueLabel={per100}
                periodLabel={t(locale, "periodMonth")}
                format={(n) => formatNumber(n, locale, 1)}
                moreLabel={t(locale, "showMore")}
              />
            </>
          )}
        </section>
      )}
    </div>
  );
}
