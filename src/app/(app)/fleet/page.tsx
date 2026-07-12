import { AppIcon } from "@/components/ui/app-icon";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, canEditModule, isAdmin } from "@/lib/auth/session";
import { VehicleCard } from "@/components/fleet/vehicle-card";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";
import { VehiclePickerDialog, type PickerVehicle } from "@/components/fleet/vehicle-picker-dialog";
import { ArchivedVehicleActions } from "@/components/fleet/archived-vehicle-actions";
import { Button } from "@/components/ui/button";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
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
  if (!hasModuleAccess(session, "fleet")) {
    redirect("/login");
  }

  const params = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fleet");
  const supabase = await createClient();
  const orgId = session.organization.id;

  const vehiclesQuery = supabase
    .from("vehicles")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("fleet_number");

  const [{ data: vehicles }, { data: healthRows }, { data: employees }, { data: archivedRows }] =
    await Promise.all([
      vehiclesQuery,
      supabase.from("vehicle_health").select("*").eq("organization_id", orgId),
      supabase.from("employees").select("id, full_name, photo_path").eq("organization_id", orgId).eq("is_active", true),
      supabase
        .from("vehicles")
        .select("id, fleet_number, plate_number, make, model, archived_at")
        .eq("organization_id", orgId)
        .eq("is_archived", true)
        .order("archived_at", { ascending: false }),
    ]);
  const archived = (archivedRows as
    | { id: string; fleet_number: string; plate_number: string; make: string; model: string; archived_at: string | null }[]
    | null) ?? [];

  const healthMap = new Map(
    (healthRows as VehicleHealth[] | null)?.map((h) => [h.id, h]) ?? [],
  );
  const employeeRows =
    (employees as Pick<Employee, "id" | "full_name" | "photo_path">[] | null) ?? [];
  const employeeMap = new Map(employeeRows.map((e) => [e.id, e]));
  // Подписанные URL только для фото назначенных водителей — не для всего штата.
  const assignedIds = new Set(
    ((vehicles as Vehicle[] | null) ?? []).map((v) => v.assigned_employee_id).filter(Boolean),
  );
  const photoUrls = await getSignedUrls(
    STORAGE_BUCKETS.documents,
    employeeRows
      .filter((e) => assignedIds.has(e.id))
      .map((e) => e.photo_path)
      .filter((p): p is string => Boolean(p)),
  );

  const fuelFilter = FUEL_TYPES.includes(params.fuel as VehicleFuelType)
    ? (params.fuel as VehicleFuelType)
    : null;
  const freeOnly = params.free === "1";

  // Свободное авто = без водителя И доступно (не сломано / не в ремонте).
  const AVAILABLE = new Set(["active", "at_base", "reserved"]);
  const isFree = (v: Vehicle) => v.assigned_employee_id === null && AVAILABLE.has(v.status);

  // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
  const allVehicles = ((vehicles as Vehicle[] | null) ?? []).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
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
  const driverOf = (v: Vehicle) =>
    v.assigned_employee_id ? employeeMap.get(v.assigned_employee_id) : undefined;
  const driverNameOf = (v: Vehicle) => driverOf(v)?.full_name ?? "";
  const driverPhotoOf = (v: Vehicle) => {
    const path = driverOf(v)?.photo_path;
    return path ? photoUrls.get(path) ?? null : null;
  };
  // Пикер для «Добавить повреждения»: все машины (без учёта фильтров списка),
  // гейт — как у целевой страницы /fleet/[id]/damage (edit fleet или inspection).
  const canAddDamage = canEdit || canEditModule(session, "inspection");
  const pickerVehicles: PickerVehicle[] = allVehicles.map((v) => ({
    id: v.id,
    title: `${v.plate_number} · ${[v.make, v.model].filter(Boolean).join(" ")}`,
    subtitle: `№ ${v.fleet_number}${driverNameOf(v) ? ` · ${driverNameOf(v)}` : ""}`,
    haystack: [v.fleet_number, v.plate_number, v.make, v.model, driverNameOf(v), v.gls_tour_number ?? ""]
      .join(" ")
      .toLowerCase(),
  }));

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
        driverPhotoUrl={driverPhotoOf(v)}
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
      {/* Мини-фильтр «свободные» слева + кнопки действий справа — один ряд,
          поэтому подписи кнопок короткие (полные названия внутри пикера/формы). */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link
          href={hrefWith({ free: freeOnly ? null : "1" })}
          aria-pressed={freeOnly}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium shadow-sm transition ${
            freeOnly
              ? "bg-accent text-accent-foreground"
              : "bg-card text-foreground hover:bg-muted"
          }`}
        >
          <span className={`size-2 rounded-full ${freeOnly ? "bg-accent-foreground" : "bg-success"}`} />
          {t(locale, "freeVehicles")}
          <span className={freeOnly ? "opacity-80" : "text-muted-foreground"}>· {freeCount}</span>
        </Link>
        <div className="flex shrink-0 items-center gap-2">
          {canAddDamage && (
            <VehiclePickerDialog
              vehicles={pickerVehicles}
              buttonLabel={t(locale, "damagesBtnShort")}
              title={t(locale, "pickVehicleTitle")}
              placeholder={t(locale, "search")}
              empty={t(locale, "noVehicles")}
            />
          )}
          <Link href="/fleet/new" className={canEdit ? "" : "hidden"}>
            <Button className="px-3">＋ {t(locale, "addVehicleShort")}</Button>
          </Link>
        </div>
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
                {fuel === "electric" ? <AppIcon name="zap" className="mr-0.5 inline size-3 -translate-y-px" /> : null}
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

      {archived.length > 0 && (
        <details className="group mt-4">
          <summary className="cursor-pointer list-none rounded-2xl bg-card px-4 py-3 text-sm font-semibold shadow-sm">
            <AppIcon name="archive" className="inline size-4 -translate-y-px" /> {t(locale, "fleetArchive")} ({archived.length})
            <span className="ml-1 inline-block text-muted-foreground transition-transform group-open:rotate-90">›</span>
          </summary>
          <div className="mt-2 space-y-2">
            {archived.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl bg-card p-3 opacity-70 shadow-sm">
                <Link href={`/fleet/${a.id}`} className="min-w-0">
                  <p className="truncate text-sm font-extrabold tracking-wide">{a.plate_number}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[a.make, a.model].filter(Boolean).join(" ")} · № {a.fleet_number}
                    {a.archived_at ? ` · ${a.archived_at.slice(0, 10)}` : ""}
                  </p>
                </Link>
                <ArchivedVehicleActions
                  vehicleId={a.id}
                  plate={a.plate_number}
                  canDelete={isAdmin(session)}
                />
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
