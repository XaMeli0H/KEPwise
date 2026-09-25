import { AppIcon } from "@/components/ui/app-icon";
import { homePath } from "@/lib/auth/home";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, canEditModule, isAdmin , canWrite } from "@/lib/auth/session";
import { VehicleCard } from "@/components/fleet/vehicle-card";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";
import { VehiclePickerDialog, type PickerVehicle } from "@/components/fleet/vehicle-picker-dialog";
import { ArchivedVehicleActions } from "@/components/fleet/archived-vehicle-actions";
import { HandoverMenu } from "@/components/fleet/handover-menu";
import { Button } from "@/components/ui/button";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { hasServiceBase } from "@/lib/maintenance/calc";
import {
  resolveVehicleStage,
  stageToFilter,
  VEHICLE_STAGE_FILTERS,
  STAGE_FILTER_LABEL_KEY,
  type VehicleStageFilter,
} from "@/lib/fleet/stage";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import type {
  Employee,
  Vehicle,
  VehicleHealth,
} from "@/types/database";

export default async function FleetPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; fuel?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Не на /login: вошедшего /login шлёт обратно сюда — петля (прогон 11.09).
  if (!hasModuleAccess(session, "fleet")) redirect(homePath(session));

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

  const stageFilter = VEHICLE_STAGE_FILTERS.includes(
    params.stage as VehicleStageFilter,
  )
    ? (params.stage as VehicleStageFilter)
    : null;
  // Ортогональный фильтр по топливу — пока только «электро» (тумблер).
  const electricOnly = params.fuel === "electric";

  // Стадия-фильтр машины = схлопнутая стадия (обе сервисных → «service»).
  const stageOf = (v: Vehicle): VehicleStageFilter =>
    stageToFilter(
      resolveVehicleStage(
        v.status,
        healthMap.get(v.id)?.health_status ?? "green",
        Boolean(v.assigned_employee_id),
        hasServiceBase(v.last_service_odometer),
      ),
    );

  // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
  const allVehicles = ((vehicles as Vehicle[] | null) ?? []).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
  const filtered = allVehicles.filter(
    (v) =>
      (!stageFilter || stageOf(v) === stageFilter) &&
      (!electricOnly || v.fuel_type === "electric"),
  );

  // Счётчики стадий считаем по «электро-срезу», когда тумблер включён —
  // числа на чипах совпадают с тем, что видно в списке.
  const stageBase = electricOnly
    ? allVehicles.filter((v) => v.fuel_type === "electric")
    : allVehicles;
  const stageCounts: Record<VehicleStageFilter, number> = {
    free: 0,
    working: 0,
    service: 0,
    in_repair: 0,
    broken: 0,
  };
  for (const v of stageBase) stageCounts[stageOf(v)]++;
  const electricCount = allVehicles.filter(
    (v) => v.fuel_type === "electric",
  ).length;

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

  // Build a /fleet URL, changing only the named filter and keeping the other.
  const buildHref = (next: { stage?: string | null; fuel?: string | null }) => {
    const stage = next.stage !== undefined ? next.stage : stageFilter;
    const fuel = next.fuel !== undefined ? next.fuel : electricOnly ? "electric" : null;
    const qs = new URLSearchParams();
    if (stage) qs.set("stage", stage);
    if (fuel) qs.set("fuel", fuel);
    const s = qs.toString();
    return `/fleet${s ? `?${s}` : ""}`;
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
          {canEdit && <HandoverMenu />}
        </div>
      )}

      {/* Фильтры: 5 стадий + «Электро» шестой ячейкой (сетка 3×2).
          Тап по активному чипу сбрасывает свой фильтр; «Электро» ортогонален
          стадиям (фуел-фильтр) и комбинируется с ними. */}
      <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        {VEHICLE_STAGE_FILTERS.map((stage) => {
          const active = stageFilter === stage;
          return (
            <Link replace
              key={stage}
              href={buildHref({ stage: active ? null : stage })}
              aria-pressed={active}
              className={`rounded-xl p-2 shadow-sm ${
                active ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className="font-semibold">{stageCounts[stage]}</p>
              <p className="text-muted-foreground">
                {t(locale, STAGE_FILTER_LABEL_KEY[stage])}
              </p>
            </Link>
          );
        })}
        <Link replace
          href={buildHref({ fuel: electricOnly ? null : "electric" })}
          aria-pressed={electricOnly}
          className={`rounded-xl p-2 shadow-sm ${
            electricOnly ? "bg-success/15 ring-1 ring-success" : "bg-card"
          }`}
        >
          <p className={`font-semibold ${electricOnly ? "text-success" : ""}`}>
            {electricCount}
          </p>
          <p
            className={`inline-flex items-center gap-0.5 ${
              electricOnly ? "text-success" : "text-muted-foreground"
            }`}
          >
            <AppIcon name="zap" className="size-3" />
            {t(locale, "fuelElectric")}
          </p>
        </Link>
      </div>

      <FleetSearchList
        cards={cards}
        // Массовый перевод: то же правило, что у одиночного в карточке —
        // админ компании с правом записи и хотя бы двумя локациями.
        bulk={
          isAdmin(session) && canWrite(session) && session.depots.length > 1
            ? {
                labels: Object.fromEntries(allVehicles.map((v) => [v.id, v.plate_number])),
                locations: session.depots,
                currentId: session.organization!.id,
              }
            : undefined
        }
        placeholder={t(locale, "search")}
        // «Машин пока нет» — только когда их правда нет. Под фильтром список
        // пуст по другой причине, и прежний текст читался как «парк пропал».
        empty={
          stageFilter || electricOnly
            ? t(locale, "noVehiclesForFilter")
            : t(locale, "noVehicles")
        }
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
                <Link prefetch={false} href={`/fleet/${a.id}`} className="min-w-0">
                  <p className="truncate text-sm font-extrabold tracking-wide">{a.plate_number}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[a.make, a.model].filter(Boolean).join(" ")} · № {a.fleet_number}
                    {a.archived_at ? ` · ${a.archived_at.slice(0, 10)}` : ""}
                  </p>
                </Link>
                <ArchivedVehicleActions
                  vehicleId={a.id}
                  plate={a.plate_number}
                  canDelete={isAdmin(session) && canWrite(session)}
                />
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
