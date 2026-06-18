import Link from "next/link";
import type { Vehicle, VehicleHealth } from "@/types/database";
import { HealthBadge } from "@/components/ui/health-badge";
import { tFormat, type Locale } from "@/lib/i18n/messages";

export function VehicleCard({
  vehicle,
  health,
  driverName,
  locale,
}: {
  vehicle: Vehicle;
  health?: VehicleHealth | null;
  driverName?: string | null;
  locale: Locale;
}) {
  return (
    <Link
      href={`/fleet/${vehicle.id}`}
      className="block rounded-2xl border border-border bg-card p-4 shadow-sm transition hover:border-blue-200"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-base font-semibold text-foreground">
            {vehicle.fleet_number}
          </p>
          <p className="text-sm text-muted-foreground">{vehicle.plate_number}</p>
        </div>
        {health && <HealthBadge status={health.health_status} />}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
        <span>
          {[vehicle.make, vehicle.model].filter(Boolean).join(" ") || "—"}
        </span>
        <span>{vehicle.current_odometer.toLocaleString(locale)} km</span>
        {driverName && <span className="col-span-2">👤 {driverName}</span>}
        {vehicle.geo_zone && <span className="col-span-2">📍 {vehicle.geo_zone}</span>}
        {health && (
          <span className="col-span-2">
            {tFormat(locale, "serviceIn", {
              km: health.km_until_service.toLocaleString(locale),
            })}
          </span>
        )}
      </div>
    </Link>
  );
}
