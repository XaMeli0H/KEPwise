// Список «Автопарк» — общий загрузчик и строка-карточка (ПК 03.10, задача 5).
//
// До 03.10 всё это жило в `fleet/page.tsx`. На ПК список стоит слева от
// карточки колонкой (`fleet/@list/default.tsx`), а страница раздела показывает
// плитки стадий и архив — и обе берут строки отсюда. Строка колонки — ТА ЖЕ
// серверная `VehicleCard`, что на телефоне: паритет информации по построению,
// i18n в клиент не уезжает. `cache()` — на `/fleet` страницу и слот зовут в
// одном запросе, и парк читается один раз.
//
// Логика запросов и порядка — без изменений относительно страницы до выноса:
// одна волна запросов, порядок по цифрам госномера, те же метки у карточки.
// Фильтры (`?stage=`, `?fuel=`, чипы колонки) накладываются уже по тегам
// строк: порядок устойчивый, результат тот же, что фильтровать до сортировки.
import "server-only";

import { cache } from "react";
import Link from "next/link";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { createClient } from "@/lib/supabase/server";
import { ActionError } from "@/lib/actions/action-error";
import { canWrite, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { VehicleCard } from "@/components/fleet/vehicle-card";
import type { FleetCard } from "@/components/fleet/fleet-search-list";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { getFxDuesByVehicle } from "@/lib/inspection/extinguisher-query";
import { fxDaysLeft, fxTone, formatDueMonth } from "@/lib/inspection/extinguisher";
import { comparePlates } from "@/lib/fleet/sort";
import { hasServiceBase } from "@/lib/maintenance/calc";
import {
  resolveVehicleStage,
  stageToFilter,
  VEHICLE_STAGE_FILTERS,
  type VehicleStageFilter,
} from "@/lib/fleet/stage";
import { employeePhotoSignedUrls } from "@/lib/personnel/sick-notes-server";
import { loadDriversAway } from "@/lib/fleet/driver-away-server";
import { driverOnDuty } from "@/lib/fleet/driver-away";
import { driverAwayText } from "@/lib/fleet/driver-away-text";
import { freeToday, serviceRows, type FreeRow } from "@/lib/fleet/roster-rows";
import { isMobileDevice } from "@/lib/layout/desktop";
import type { Employee, SessionContext, Vehicle, VehicleFuelType, VehicleHealth } from "@/types/database";

/** Тег «электро» строки — ортогонален стадии, сочетается с любой из пяти. */
export const ELECTRIC_TAG = "electric";

/** Строка списка: карточка с тегами стадии и топлива — по ним фильтруют и страница, и колонка. */
export type FleetRosterCard = FleetCard & { tags: string[] };

/** Списанная машина — строка архива (ссылка в колонке; на странице ещё и действия). */
export type ArchivedVehicleRow = {
  id: string;
  fleet_number: string;
  plate_number: string;
  make: string;
  model: string;
  archived_at: string | null;
  assigned_employee_id: string | null;
};

export type FleetRoster = {
  /** Действующие машины по цифрам госномера — без фильтров. */
  cards: FleetRosterCard[];
  archived: ArchivedVehicleRow[];
  /** Электро во всём парке — счётчик тумблера не зависит от стадии. */
  electricCount: number;
  /** Свободные сегодня с причиной (стадия «free»); из уже прочитанных данных. */
  free: FreeRow[];
  /** Действующие машины: ответственный и стадия сегодня — вход графика «Свободные машины по дням». */
  stages: { id: string; driverId: string | null; stage: VehicleStageFilter }[];
  /** «Сегодня» в поясе фирмы, на которое посчитаны стадии и отсутствия. */
  today: string;
  /** ТО по пробегу — вход группы «Требует внимания»; только машины с внесённой базой ТО. */
  service: { id: string; plate: string; kmLeft: number }[];
  /** Массовый перевод между локациями: только админ с правом записи и двумя+ локациями. */
  bulk?: { labels: Record<string, string>; locations: SessionContext["depots"]; currentId: string };
};

/** Теги строки: стадия-фильтр и «electric» для электромобиля. */
export function fleetTags(stage: VehicleStageFilter, fuelType: VehicleFuelType | null): string[] {
  return fuelType === "electric" ? [stage, ELECTRIC_TAG] : [stage];
}

/**
 * Счётчики стадий по тегам строк. При включённом тумблере «Электро» — по
 * электро-срезу: числа на чипах совпадают с тем, что видно в списке.
 */
export function fleetStageCounts(cards: { tags: string[] }[], electricOnly: boolean): Record<VehicleStageFilter, number> {
  const counts: Record<VehicleStageFilter, number> = { free: 0, working: 0, service: 0, in_repair: 0, broken: 0 };
  for (const c of cards) {
    if (electricOnly && !c.tags.includes(ELECTRIC_TAG)) continue;
    for (const s of VEHICLE_STAGE_FILTERS) if (c.tags.includes(s)) counts[s]++;
  }
  return counts;
}

/**
 * Адрес `/fleet` с фильтрами по двум осям (стадия и ⚡): меняется только
 * названная ось, другая сохраняется; `null` снимает свою. Один построитель у
 * плиток телефона и дашборда ПК — клик по стадии держит ⚡ и наоборот.
 */
export function fleetFilterHref(
  current: { stage: VehicleStageFilter | null; electricOnly: boolean },
  next: { stage?: string | null; fuel?: string | null },
): string {
  const stage = next.stage !== undefined ? next.stage : current.stage;
  const fuel = next.fuel !== undefined ? next.fuel : current.electricOnly ? "electric" : null;
  const qs = new URLSearchParams();
  if (stage) qs.set("stage", stage);
  if (fuel) qs.set("fuel", fuel);
  const s = qs.toString();
  return `/fleet${s ? `?${s}` : ""}`;
}

/** Плитка-фильтр дашборда ПК: стадия или ⚡ («electric»). */
export type FleetDashTile = {
  key: VehicleStageFilter | typeof ELECTRIC_TAG;
  label: string;
  n: number;
  href: string;
  pressed: boolean;
};

/**
 * Плитки дашборда ПК — те же фильтры, что плитки телефона: пять стадий в
 * порядке `VEHICLE_STAGE_FILTERS`, затем ⚡ — всегда, и при нуле (паритет с
 * телефоном). Числа стадий — по электро-срезу при ⚡; адреса — `fleetFilterHref`
 * по двум осям; нажатая плитка снимает свою ось.
 */
export function fleetDashTiles(
  cards: { tags: string[] }[],
  electricCount: number,
  current: { stage: VehicleStageFilter | null; electricOnly: boolean },
  labels: { stage: Record<VehicleStageFilter, string>; electric: string },
): FleetDashTile[] {
  const counts = fleetStageCounts(cards, current.electricOnly);
  return [
    ...VEHICLE_STAGE_FILTERS.map((stage) => {
      const pressed = current.stage === stage;
      return { key: stage, label: labels.stage[stage], n: counts[stage], href: fleetFilterHref(current, { stage: pressed ? null : stage }), pressed };
    }),
    {
      key: ELECTRIC_TAG,
      label: labels.electric,
      n: electricCount,
      href: fleetFilterHref(current, { fuel: current.electricOnly ? null : "electric" }),
      pressed: current.electricOnly,
    },
  ];
}

/** Право видеть список парка — то же, что гард страницы `/fleet`. */
export function fleetListRight(session: SessionContext): boolean {
  return hasModuleAccess(session, "fleet");
}

/**
 * Показывается ли колонка списка на ПК: право на список И не телефон по
 * подсказке сервера. Страница и слот решают по ОДНОЙ функции, чтобы на экране
 * был ровно один список: слот с колонкой — страница свой список прячет.
 */
export function listColumnShown(session: SessionContext, h: { get(name: string): string | null }): boolean {
  return (
    fleetListRight(session) &&
    !isMobileDevice({ chUaMobile: h.get("sec-ch-ua-mobile"), userAgent: h.get("user-agent") })
  );
}

/** Ссылка на списанную машину — одна и та же строка в архиве страницы и колонки. */
export function ArchivedVehicleLink({ row, tz, locale }: { row: ArchivedVehicleRow; tz: string; locale: Locale }) {
  return (
    <Link prefetch={false} href={`/fleet/${row.id}`} className="min-w-0">
      <p className="truncate text-sm font-extrabold tracking-wide">{row.plate_number}</p>
      <p className="truncate text-xs text-muted-foreground">
        {[row.make, row.model].filter(Boolean).join(" ")} · № {row.fleet_number}
        {row.archived_at ? ` · ${formatDate(row.archived_at, tz, locale)}` : ""}
      </p>
    </Link>
  );
}

export const loadFleetRoster = cache(async (session: SessionContext): Promise<FleetRoster> => {
  const organization = session.organization;
  if (!organization) throw new Error("fleet_without_organization");
  // Второй слой (M-1, 04.10): гард страницы и колонки — та же функция, но загрузчик не должен на них полагаться.
  if (!fleetListRight(session)) throw new ActionError("Forbidden");
  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const orgId = organization.id;

  const vehiclesQuery = supabase
    .from("vehicles")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("fleet_number");

  // «Сегодня» — в поясе фирмы до волны: от него зависят отсутствия ответственных.
  const today = todayIn(organization.timezone);
  const [{ data: vehicles }, { data: healthRows }, { data: employees }, { data: archivedRows }, { data: tourRows }, fxDues, away] =
    await Promise.all([
      vehiclesQuery,
      supabase.from("vehicle_health").select("*").eq("organization_id", orgId),
      supabase.from("employees").select("id, full_name, photo_path").eq("organization_id", orgId).eq("is_active", true),
      supabase
        .from("vehicles")
        .select("id, fleet_number, plate_number, make, model, archived_at, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", true)
        .order("archived_at", { ascending: false }),
      supabase
        .from("tours")
        .select("tour_number, zone, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_active", true),
      // Огнетушители (211) — метка на строке; не прочитали — без метки, список не падает.
      getFxDuesByVehicle(orgId).catch(() => new Map<string, string>()),
      // Ответственный в отпуске или на больничном (05.10): машина «Свободна», но за ним.
      loadDriversAway(orgId, today, session.isPlatformAdmin),
    ]);
  const fxWarnOf = (vehicleId: string): { tone: "yellow" | "red"; text: string } | null => {
    const due = fxDues.get(vehicleId);
    if (!due) return null;
    const tone = fxTone(due, today);
    if (tone === "ok") return null;
    const left = fxDaysLeft(due, today);
    return {
      tone,
      text:
        left < 0
          ? tFormat(locale, "fxBannerExpired", { month: formatDueMonth(due) })
          : tFormat(locale, "fxBannerSoon", { month: formatDueMonth(due), days: String(left) }),
    };
  };
  const archived = (archivedRows as ArchivedVehicleRow[] | null) ?? [];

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
  // Служебным ключом после гарда, по папке водителя под локациями компании: после
  // переезда фото лежит под старой локацией (employeePhotoSignedUrls).
  const photoUrls = await employeePhotoSignedUrls(
    organization,
    employeeRows.filter((e) => assignedIds.has(e.id)),
  );

  // Стадия-фильтр машины = схлопнутая стадия (обе сервисных → «service»).
  const stageOf = (v: Vehicle): VehicleStageFilter =>
    stageToFilter(
      resolveVehicleStage(
        v.status,
        healthMap.get(v.id)?.health_status ?? "green",
        driverOnDuty(v.assigned_employee_id, away),
        hasServiceBase(v.last_service_odometer),
      ),
    );

  // По цифрам госномера (решение владельца 01.10): машину ищут по номеру на
  // табличке, а не по внутреннему номеру программы.
  const allVehicles = ((vehicles as Vehicle[] | null) ?? []).sort((a, b) =>
    comparePlates(a.plate_number, b.plate_number),
  );
  const electricCount = allVehicles.filter((v) => v.fuel_type === "electric").length;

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
  const awayTextOf = (v: Vehicle) =>
    v.assigned_employee_id ? driverAwayText(away.get(v.assigned_employee_id), today, locale) : null;
  const cards: FleetRosterCard[] = allVehicles.map((v) => ({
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
        fxWarn={fxWarnOf(v.id)}
        driverAwayText={awayTextOf(v)}
      />
    ),
    tags: fleetTags(stageOf(v), v.fuel_type),
  }));

  return {
    cards,
    archived,
    electricCount,
    free: freeToday(
      allVehicles.map((v) => ({ id: v.id, plate: v.plate_number, stage: stageOf(v), awayText: awayTextOf(v) })),
      t(locale, "dashNoDriver"),
    ),
    stages: allVehicles.map((v) => ({ id: v.id, driverId: v.assigned_employee_id ?? null, stage: stageOf(v) })),
    today,
    service: serviceRows(
      allVehicles.map((v) => ({ id: v.id, plate: v.plate_number, last_service_odometer: v.last_service_odometer, stage: stageOf(v) })),
      new Map((healthRows as VehicleHealth[] | null)?.map((h) => [h.id, h.km_until_service]) ?? []),
    ),
    // Массовый перевод: то же правило, что у одиночного в карточке —
    // админ компании с правом записи и хотя бы двумя локациями.
    bulk:
      isAdmin(session) && canWrite(session) && session.depots.length > 1
        ? {
            labels: Object.fromEntries(allVehicles.map((v) => [v.id, v.plate_number])),
            locations: session.depots,
            currentId: orgId,
          }
        : undefined,
  };
});
