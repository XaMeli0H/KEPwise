import Link from "next/link";
import type { Vehicle, VehicleHealth, VehicleFuelType } from "@/types/database";
import { HealthBadge } from "@/components/ui/health-badge";
import { VehicleImage } from "@/components/fleet/vehicle-image";
import { t, type Locale } from "@/lib/i18n/messages";

function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

const FUEL_KEY: Record<VehicleFuelType, string> = {
  diesel: "fuelDiesel",
  petrol: "fuelPetrol",
  electric: "fuelElectric",
};

function FuelBadge({ fuel, locale }: { fuel: VehicleFuelType; locale: Locale }) {
  const electric = fuel === "electric";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
        electric
          ? "bg-success/15 text-success"
          : "bg-muted text-muted-foreground"
      }`}
    >
      {electric ? "⚡ " : ""}
      {t(locale, FUEL_KEY[fuel])}
    </span>
  );
}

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
  const brand = vehicle.make?.toUpperCase() || vehicle.fleet_number;
  const showService = health && Number.isFinite(health.km_until_service);
  const serviceLow = health ? health.km_until_service <= 2000 : false;

  return (
    <Link
      href={`/fleet/${vehicle.id}`}
      className="block rounded-2xl border border-border bg-card p-4 shadow-sm transition hover:border-accent/40"
    >
      {/* Шапка: марка / модель / год  +  бейдж топлива и здоровья.
          Справа — слот под фото (пока пуст: VehicleImage без ключа = null). */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold leading-tight tracking-tight text-foreground">
            {brand}
          </p>
          {vehicle.model && (
            <p className="truncate text-sm font-medium text-foreground/80">
              {vehicle.model}
            </p>
          )}
          {vehicle.year && (
            <p className="text-xs text-muted-foreground">{vehicle.year}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <FuelBadge fuel={vehicle.fuel_type ?? "diesel"} locale={locale} />
          {health && <HealthBadge status={health.health_status} />}
        </div>
      </div>

      {/* Слот под реальное фото авто (см. vehicle-image.tsx). Без ключа не рендерится. */}
      <div className="pointer-events-none mt-1 flex h-0 items-center justify-end overflow-visible">
        <VehicleImage make={vehicle.make} model={vehicle.model} year={vehicle.year} />
      </div>

      {/* Водитель */}
      <div className="mt-3 flex items-center gap-2 text-sm">
        {driverName ? (
          <>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
              {initials(driverName)}
            </span>
            <span className="truncate text-muted-foreground">{driverName}</span>
          </>
        ) : (
          <span className="truncate text-xs text-muted-foreground/70">
            {t(locale, "noDriver")}
          </span>
        )}
      </div>

      {/* Низ: гос-номер  +  пробег и «до ТО» */}
      <div className="mt-3 flex items-end justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold tracking-wide text-foreground">
            {vehicle.plate_number}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">
            № {vehicle.fleet_number}
          </p>
        </div>
        <div className="flex shrink-0 items-end gap-4 text-right">
          <div>
            <p className="text-sm font-semibold text-foreground">
              {vehicle.current_odometer.toLocaleString(locale)}
            </p>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {t(locale, "km")}
            </p>
          </div>
          {showService && (
            <div>
              <p
                className={`text-sm font-semibold ${
                  serviceLow ? "text-warning" : "text-foreground"
                }`}
              >
                {health!.km_until_service.toLocaleString(locale)}
              </p>
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                {t(locale, "untilService")}
              </p>
            </div>
          )}
        </div>
      </div>
    </Link>
  );
}
