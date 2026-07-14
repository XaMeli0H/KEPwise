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
} from "@/types/database";

// Операционное состояние машины для фильтра: свободна / в ремонте / занята.
type VehicleState = "free" | "repair" | "busy";
const VEHICLE_STATES: VehicleState[] = ["free", "repair", "busy"];
const STATE_KEY: Record<VehicleState, string> = {
  free: "freeVehicles",
  repair: "filterInRepair",
  busy: "filterBusy",
};

export default async function FleetPage({
  searchParams,
}: {
  searchParams: Promise<{ health?: string; state?: string }>;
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

  const [{ data: vehicles }, { data: healthRows }, { data: employees }, { data: archivedRows }, { data: tourRows }] =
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
      supabase
        .from("tours")
        .select("tour_number, zone, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_active", true),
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

  const stateFilter = VEHICLE_STATES.includes(params.state as VehicleState)
    ? (params.state as VehicleState)
    : null;

  // Свободное авто = без водителя И доступно (не сломано / не в ремонте).
  const AVAILABLE = new Set(["active", "at_base", "reserved"]);
  const isFree = (v: Vehicle) => v.assigned_employee_id === null && AVAILABLE.has(v.status);
  // «В ремонте» = оба нерабочих статуса (исходы «поломки»: ремонт и простой).
  const REPAIR = new Set(["in_maintenance", "out_of_service"]);
  const stateOf = (v: Vehicle): VehicleState | null =>
    REPAIR.has(v.status) ? "repair" : v.assigned_employee_id !== null ? "busy" : isFree(v) ? "free" : null;

  // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
  const allVehicles = ((vehicles as Vehicle[] | null) ?? []).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
  const filtered = allVehicles.filter((v) => {
    if (params.health) {
      const health = healthMap.get(v.id);
      if (health?.health_status !== params.health) return false;
    }
    if (stateFilter && stateOf(v) !== stateFilter) return false;
    return true;
  });

  const counts = { green: 0, yellow: 0, red: 0 };
  for (const h of healthRows ?? []) {
    counts[h.health_status as keyof typeof counts]++;
  }

  const stateCounts: Record<VehicleState, number> = { free: 0, repair: 0, busy: 0 };
  for (const v of allVehicles) {
    const s = stateOf(v);
    if (s) stateCounts[s]++;
  }

  // View-models for the cards: server-rendered VehicleCard + a haystack for live search.
  const driverOf = (v: Vehicle) =>
    v.assigned_employee_id ? employeeMap.get(v.assigned_employee_id) : undefined;
  const driverNameOf = (v: Vehicle) => driverOf(v)?.full_name ?? "";
  // Тур/индекс машины — от закреплённого водителя (для живого поиска по списку).
  const toursByEmp = new Map<string, string>();
  for (const tr of (tourRows as { tour_number: string; zone: string | null; assigned_employee_id: string | null }[] | null) ?? []) {
    if (!tr.assigned_employee_id) continue;
    const label = `${tr.tour_number} ${tr.zone ?? ""}`.trim();
    toursByEmp.set(
      tr.assigned_employee_id,
      [toursByEmp.get(tr.assigned_employee_id), label].filter(Boolean).join(" "),
    );
  }
  const tourOf = (v: Vehicle) =>
    v.assigned_employee_id ? toursByEmp.get(v.assigned_employee_id) ?? "" : "";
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
    haystack: [v.fleet_number, v.plate_number, v.make, v.model, driverNameOf(v), tourOf(v)]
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
      tourOf(v),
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
  const hrefWith = (next: { health?: string | null; state?: string | null }) => {
    const sp = new URLSearchParams();
    const health = next.health !== undefined ? next.health : params.health;
    const state = next.state !== undefined ? next.state : stateFilter;
    if (health) sp.set("health", health);
    if (state) sp.set("state", state);
    const qs = sp.toString();
    return qs ? `/fleet?${qs}` : "/fleet";
  };

  return (
    <div>
      {(canAddDamage || canEdit) && (
        <div className="mb-3 grid grid-cols-2 items-stretch gap-2">
          {/* items-stretch + h-full: обе кнопки одной высоты, даже когда длинная
              подпись переносится на две строки — симметрично на любой ширине. */}
          {canAddDamage && (
            <VehiclePickerDialog
              vehicles={pickerVehicles}
              buttonLabel={t(locale, "dmgAddDamages")}
              buttonClassName={canEdit ? "h-full w-full" : "col-span-2 w-full"}
              title={t(locale, "pickVehicleTitle")}
              placeholder={t(locale, "search")}
              empty={t(locale, "noVehicles")}
              noResults={t(locale, "nothingFound")}
            />
          )}
          {canEdit && (
            <Link href="/fleet/new" className={canAddDamage ? "h-full" : "col-span-2"}>
              <Button className="h-full w-full px-3">＋ {t(locale, "addVehicle")}</Button>
            </Link>
          )}
        </div>
      )}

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

      {/* Filter by vehicle state (free / in repair / busy) — toggle: tap active chip to clear. */}
      <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        {VEHICLE_STATES.map((state) => {
          const active = stateFilter === state;
          return (
            <Link
              key={state}
              href={hrefWith({ state: active ? null : state })}
              aria-pressed={active}
              className={`rounded-xl p-2 shadow-sm ${
                active ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className="font-semibold">{stateCounts[state]}</p>
              <p className="text-muted-foreground">{t(locale, STATE_KEY[state])}</p>
            </Link>
          );
        })}
      </div>

      <FleetSearchList
        cards={cards}
        placeholder={t(locale, "search")}
        empty={t(locale, "noVehicles")}
        noResults={t(locale, "nothingFound")}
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
