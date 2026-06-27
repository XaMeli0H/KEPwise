import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getVehicleFuelHistory } from "@/lib/fuel/query";
import { FuelEntryForm } from "@/components/fuel/fuel-entry-form";
import { FuelHistoryRow } from "@/components/fuel/fuel-history-row";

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
        <h1 className="text-xl font-extrabold tracking-wide">{data.vehicle.plate_number}</h1>
        <p className="text-xs text-muted-foreground">
          {[data.vehicle.make, data.vehicle.model].filter(Boolean).join(" ")} · № {data.vehicle.fleet_number}
        </p>
      </div>

      <FuelEntryForm
        vehicleId={vehicleId}
        previousOdometer={data.previousOdometer}
        fuelType={data.vehicle.fuel_type ?? "diesel"}
      />

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "fuelHistory")}</p>
        {data.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
        ) : (
          <div className="space-y-2">
            {data.rows.map((r) => (
              <FuelHistoryRow key={r.id} row={r} fuelType={data.vehicle.fuel_type ?? "diesel"} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
