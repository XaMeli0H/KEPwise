import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getFuelOverview, type FuelMonthRow } from "@/lib/fuel/query";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { FuelBadge } from "@/components/fleet/fuel-badge";
import type { Locale } from "@/lib/i18n/messages";
import type { VehicleFuelType } from "@/types/database";

function Metric({
  row,
  fuelType,
  locale,
}: {
  row: FuelMonthRow | null;
  fuelType: VehicleFuelType;
  locale: Locale;
}) {
  if (!row) return <p className="text-xs text-muted-foreground">{t(locale, "fuelNoData")}</p>;
  if (row.lPer100 == null)
    return <p className="text-xs text-muted-foreground">{t(locale, "fuelBaseline")}</p>;
  const units = fuelUnitKeys(fuelType);
  const dir = row.trend?.direction;
  const trendClass =
    dir === "up" ? "text-danger" : dir === "down" ? "text-success" : "text-muted-foreground";
  return (
    <div className="text-right">
      <p className="text-lg font-semibold">
        {row.lPer100.toFixed(1)}{" "}
        <span className="text-xs font-normal text-muted-foreground">{t(locale, units.per100)}</span>
      </p>
      {row.trend && (
        <p className={`text-xs ${trendClass}`}>
          {row.trend.deltaPct > 0 ? "+" : ""}
          {row.trend.deltaPct.toFixed(1)}%
        </p>
      )}
      {row.anomaly && <p className="text-xs text-danger">⚠ {t(locale, "fuelAnomaly")}</p>}
    </div>
  );
}

export default async function FuelPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const vehicles = await getFuelOverview(session.organization.id);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "fuel")}</h1>
        <a
          href="/api/fuel/export"
          className="rounded-xl border border-border bg-card px-3 py-2 text-sm"
        >
          {t(locale, "exportExcel")}
        </a>
      </div>
      <div className="space-y-2">
        {vehicles.map((v) => (
          <Link
            key={v.vehicleId}
            href={`/fuel/${v.vehicleId}`}
            className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm transition duration-100 active:scale-[0.99]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="font-semibold">{v.fleetNumber}</p>
                <FuelBadge fuel={v.fuelType} locale={locale} />
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {[v.make, v.model].filter(Boolean).join(" ")}
                {(v.make || v.model) ? " · " : ""}
                {v.plateNumber}
              </p>
            </div>
            <Metric row={v.latest} fuelType={v.fuelType} locale={locale} />
          </Link>
        ))}
      </div>
    </div>
  );
}
