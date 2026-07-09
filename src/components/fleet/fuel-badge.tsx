// Shared fuel-type badge — used by both the fleet cards and the fuel section so
// the two stay visually in sync (same vehicle → same badge everywhere).
import { AppIcon } from "@/components/ui/app-icon";
import type { VehicleFuelType } from "@/types/database";
import { t, type Locale } from "@/lib/i18n/messages";

const FUEL_KEY: Record<VehicleFuelType, string> = {
  diesel: "fuelDiesel",
  petrol: "fuelPetrol",
  electric: "fuelElectric",
};

export function FuelBadge({
  fuel,
  locale,
  className = "",
}: {
  fuel: VehicleFuelType;
  locale: Locale;
  className?: string;
}) {
  const electric = fuel === "electric";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
        electric ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"
      } ${className}`}
    >
      {electric ? <AppIcon name="zap" className="mr-0.5 inline size-3 -translate-y-px" /> : null}
      {t(locale, FUEL_KEY[fuel])}
    </span>
  );
}
