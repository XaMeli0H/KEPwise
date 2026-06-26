import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { VehicleCard } from "@/components/fleet/vehicle-card";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";
import { Button } from "@/components/ui/button";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type {
  Employee,
  Vehicle,
  VehicleHealth,
  VehicleFuelType,
} from "@/types/database";

const FUEL_TYPES: VehicleFuelType[] = ["diesel", "petrol", "electric"];
const FUEL_KEY: Record<VehicleFuelType, string> = {
  diesel: "fuelDiesel",
  petrol: "fuelPetrol",
  electric: "fuelElectric",
};

export default async function FleetPage({
  searchParams,
}: {
  searchParams: Promise<{ health?: string; fuel?: string; free?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet") && session.membership?.role !== "admin") {
    redirect("/login");
  }

  const params = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const orgId = session.organization.id;

  const vehiclesQuery = supabase
    .from("vehicles")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("fleet_number");

  const [{ data: vehicles }, { data: healthRows }, { data: employees }] = await Promise.all([
    vehiclesQuery,
    supabase.from("vehicle_health").select("*").eq("organization_id", orgId),
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId).eq("is_active", true),
  ]);

  const healthMap = new Map(
    (healthRows as VehicleHealth[] | null)?.map((h) => [h.id, h]) ?? [],
  );
  const employeeMap = new Map(
    (employees as Pick<Employee, "id" | "full_name">[] | null)?.map((e) => [e.id, e.full_name]) ?? [],
  );

  const fuelFilter = FUEL_TYPES.includes(params.fuel as VehicleFuelType)
    ? (params.fuel as VehicleFuelType)
    : null;
  const freeOnly = params.free === "1";

  // Свободное авто = без водителя И доступно (не сломано / не в ремонте).
  const AVAILABLE = new Set(["active", "at_base", "reserved"]);
  const isFree = (v: Vehicle) => v.assigned_employee_id === null && AVAILABLE.has(v.status);

  const allVehicles = (vehicles as Vehicle[] | null) ?? [];
  const freeCount = allVehicles.filter(isFree).length;
  const filtered = allVehicles.filter((v) => {
    if (params.health) {
      const health = healthMap.get(v.id);
      if (health?.health_status !== params.health) return false;
    }
    if (fuelFilter && (v.fuel_type ?? "diesel") !== fuelFilter) return false;
    if (freeOnly && !isFree(v)) return false;
    return true;
  });

  const counts = { green: 0, yellow: 0, red: 0 };
  for (const h of healthRows ?? []) {
    counts[h.health_status as keyof typeof counts]++;
  }

  const fuelCounts: Record<VehicleFuelType, number> = { diesel: 0, petrol: 0, electric: 0 };
  for (const v of allVehicles) fuelCounts[v.fuel_type ?? "diesel"]++;

  // View-models for the cards: server-rendered VehicleCard + a haystack for live search.
  const driverNameOf = (v: Vehicle) =>
    v.assigned_employee_id ? employeeMap.get(v.assigned_employee_id) ?? "" : "";
  const cards: FleetCard[] = filtered.map((v) => ({
    key: v.id,
    haystack: [
      v.fleet_number,
      v.plate_number,
      v.make,
      v.model,
      v.year ?? "",
      driverNameOf(v),
      v.gls_tour_number ?? "",
      v.status,
      v.fuel_type ?? "",
    ]
      .join(" ")
      .toLowerCase(),
    node: (
      <VehicleCard
        vehicle={v}
        health={healthMap.get(v.id)}
        driverName={driverNameOf(v) || null}
        locale={locale}
      />
    ),
  }));

  // Build a /fleet URL toggling one filter while preserving the others.
  const hrefWith = (next: { health?: string | null; fuel?: string | null; free?: string | null }) => {
    const sp = new URLSearchParams();
    const health = next.health !== undefined ? next.health : params.health;
    const fuel = next.fuel !== undefined ? next.fuel : fuelFilter;
    const free = next.free !== undefined ? next.free : freeOnly ? "1" : null;
    if (health) sp.set("health", health);
    if (fuel) sp.set("fuel", fuel);
    if (free) sp.set("free", free);
    const qs = sp.toString();
    return qs ? `/fleet?${qs}` : "/fleet";
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t(locale, "fleet")}</h1>
        <Link href="/fleet/new">
          <Button>{t(locale, "addVehicle")}</Button>
        </Link>
      </div>

      {/* Мини-фильтр: только свободные авто (без водителя и доступные). */}
      <div className="mb-3">
        <Link
          href={hrefWith({ free: freeOnly ? null : "1" })}
          aria-pressed={freeOnly}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium shadow-sm transition ${
            freeOnly
              ? "bg-accent text-accent-foreground"
              : "bg-card text-foreground hover:bg-muted"
          }`}
        >
          <span className={`size-2 rounded-full ${freeOnly ? "bg-accent-foreground" : "bg-success"}`} />
          {t(locale, "freeVehicles")}
          <span className={freeOnly ? "opacity-80" : "text-muted-foreground"}>· {freeCount}</span>
        </Link>
      </div>

      <div className="mb-3 grid grid-cols-3 gap-2 text-center text-xs">
        {(["green", "yellow", "red"] as const).map((status) => {
          const active = params.health === status;
          // Toggle: clicking the active chip clears the health filter.
          return (
            <Link
              key={status}
              href={hrefWith({ health: active ? null : status })}
              aria-pressed={active}
              className={`rounded-xl p-3 shadow-sm ${
                active ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className="font-semibold">{counts[status]}</p>
              <p className="text-muted-foreground">{t(locale, status)}</p>
            </Link>
          );
        })}
      </div>

      {/* Filter by fuel type — toggle: tap active chip to clear. */}
      <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        {FUEL_TYPES.map((fuel) => {
          const active = fuelFilter === fuel;
          return (
            <Link
              key={fuel}
              href={hrefWith({ fuel: active ? null : fuel })}
              aria-pressed={active}
              className={`rounded-xl p-2 shadow-sm ${
                active ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className="font-semibold">{fuelCounts[fuel]}</p>
              <p className="text-muted-foreground">
                {fuel === "electric" ? "⚡ " : ""}
                {t(locale, FUEL_KEY[fuel])}
              </p>
            </Link>
          );
        })}
      </div>

      <FleetSearchList
        cards={cards}
        placeholder={t(locale, "search")}
        empty={t(locale, "noVehicles")}
      />
    </div>
  );
}
