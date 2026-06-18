import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getVehicleFuelHistory } from "@/lib/fuel/query";
import { FuelEntryForm } from "@/components/fuel/fuel-entry-form";

export default async function VehicleFuelPage({
  params,
}: {
  params: Promise<{ vehicleId: string }>;
}) {
  const { vehicleId } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getVehicleFuelHistory(session.organization.id, vehicleId);
  if (!data) notFound();

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{data.vehicle.fleet_number}</h1>
        <p className="text-xs text-muted-foreground">{data.vehicle.plate_number}</p>
      </div>

      <FuelEntryForm vehicleId={vehicleId} previousOdometer={data.previousOdometer} />

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "fuelHistory")}</p>
        {data.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
        ) : (
          <div className="space-y-2">
            {data.rows.map((r) => {
              const dir = r.trend?.direction;
              const trendClass =
                dir === "up"
                  ? "text-danger"
                  : dir === "down"
                    ? "text-success"
                    : "text-muted-foreground";
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between border-b border-border pb-2 text-sm last:border-0 last:pb-0"
                >
                  <div>
                    <p className="font-medium">{r.periodMonth.slice(0, 7)}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.odometer.toLocaleString()} · {r.liters.toFixed(0)} {t(locale, "fuelLiters")}
                      {r.km != null ? ` · ${r.km.toLocaleString()} ${t(locale, "fuelKmMonth")}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    {r.lPer100 != null ? (
                      <>
                        <p className="font-semibold">
                          {r.lPer100.toFixed(1)}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            {t(locale, "fuelPer100")}
                          </span>
                        </p>
                        {r.trend && (
                          <p className={`text-xs ${trendClass}`}>
                            {r.trend.deltaPct > 0 ? "+" : ""}
                            {r.trend.deltaPct.toFixed(1)}%
                          </p>
                        )}
                        {r.anomaly && <p className="text-xs text-danger">⚠ {t(locale, "fuelAnomaly")}</p>}
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">{t(locale, "fuelBaseline")}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
