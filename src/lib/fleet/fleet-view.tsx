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
// С 24.11 строки списка (`cards`) начинаются с машин «Просрочен сервис»
// (`liftServiceOverdue`); остальные поля результата идут по госномеру.
// Фильтры (`?stage=`, `?fuel=`, чипы колонки) накладываются уже по тегам
// строк: порядок устойчивый, результат тот же, что фильтровать до сортировки.
//
// «Все локации» (07.10): в общем режиме те же запросы идут по депо, где у
// человека есть право на автопарк (`scopeOrgIds`), у строки — плашка локации и
// тег `loc:<депо>` (чипы `?loc=`), ссылка — вход в депо через `/locations/open`
// обычной `<a>`. Писать отсюда нечего: массового перевода нет.
import "server-only";

import { cache } from "react";
import Link from "next/link";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { ActionError } from "@/lib/actions/action-error";
import { canWrite, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { isAllScope, locationsOpenHref, scopeGaps, scopeOrgIds } from "@/lib/auth/scope";
import { depotLabel } from "@/lib/auth/active-org";
import { locTag, scopeChips, type ScopeChip } from "@/lib/locations/scope-chips";
import { VehicleCard } from "@/components/fleet/vehicle-card";
import type { FleetCard } from "@/components/fleet/fleet-search-list";
import { t, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { getHuDuesByVehicle, getRoundStateByVehicle, type RoundState } from "@/lib/inspection/extinguisher-query";
import { liftsToTop, vehicleIssues } from "@/lib/fleet/attention";
import { issuesPill } from "@/lib/fleet/attention-text";
import { comparePlates, liftServiceOverdue } from "@/lib/fleet/sort";
import { hasServiceBase } from "@/lib/maintenance/calc";
import {
  isServiceOverdue,
  resolveVehicleStage,
  stageToFilter,
  STAGE_FILTER_ALL,
  type VehicleStage,
  VEHICLE_STAGE_FILTERS,
  type VehicleStageFilter,
} from "@/lib/fleet/stage";
import { companyOrgIdsOf, employeePhotoHrefs } from "@/lib/personnel/sick-notes-server";
import { loadDriversAway } from "@/lib/fleet/driver-away-server";
import { driverOnDuty } from "@/lib/fleet/driver-away";
import { driverAwayText } from "@/lib/fleet/driver-away-text";
import { freeToday, serviceRows, type FreeRow } from "@/lib/fleet/roster-rows";
import { isMobileDevice } from "@/lib/layout/desktop";
import type { Employee, SessionContext, Vehicle, VehicleFuelType, VehicleHealth } from "@/types/database";

/** Тег «электро» строки — ортогонален стадии, сочетается с любой из пяти. */
export const ELECTRIC_TAG = "electric";

/**
 * Строка списка: карточка с тегами стадии и топлива — по ним фильтруют и
 * страница, и колонка. `orgId` — депо машины; в общем режиме у тегов ещё
 * `loc:<депо>` (чипы локаций).
 */
export type FleetRosterCard = FleetCard & { tags: string[]; orgId: string };

/** Списанная машина — строка архива (ссылка в колонке; на странице ещё и действия). */
export type ArchivedVehicleRow = {
  id: string;
  plate_number: string;
  make: string;
  model: string;
  archived_at: string | null;
  assigned_employee_id: string | null;
  organization_id: string;
  /** Общий режим: вход в депо машины (`/locations/open`); иначе — карточка `/fleet/<id>`. */
  href?: string;
  /** Общий режим: плашка локации. */
  locationLabel?: string;
};

export type FleetRoster = {
  /**
   * Действующие машины без фильтров, в порядке показа: сначала «Просрочен сервис»,
   * дальше по цифрам госномера. Нужен чистый порядок по номеру — бери `stages`.
   */
  cards: FleetRosterCard[];
  archived: ArchivedVehicleRow[];
  /** Электро во всём парке — счётчик тумблера не зависит от стадии. */
  electricCount: number;
  /** Свободные сегодня с причиной (стадия «free»); из уже прочитанных данных. `orgId` — депо машины. */
  free: (FreeRow & { orgId: string })[];
  /** Действующие машины: ответственный и стадия сегодня — вход графика «Свободные машины по дням». */
  stages: { id: string; driverId: string | null; stage: VehicleStageFilter; orgId: string }[];
  /** «Сегодня» в поясе фирмы, на которое посчитаны стадии и отсутствия. */
  today: string;
  /** ТО по пробегу — вход группы «Требует внимания»; только машины с внесённой базой ТО. */
  service: { id: string; plate: string; kmLeft: number; orgId: string }[];
  /** Общий режим: чипы локаций (депо с правом, и с нулём); в обычном — пусто. */
  locChips: ScopeChip[];
  /** Общий режим: подписи депо без права на автопарк — строка «нет доступа к разделу». */
  gaps: string[];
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
  const counts: Record<VehicleStageFilter, number> = { working: 0, free: 0, defect: 0 };
  for (const c of cards) {
    if (electricOnly && !c.tags.includes(ELECTRIC_TAG)) continue;
    for (const s of VEHICLE_STAGE_FILTERS) if (c.tags.includes(s)) counts[s]++;
  }
  return counts;
}

/**
 * Ключ текста пустого списка страницы `/fleet`. Машин нет вовсе — «пока нет» и под
 * фильтром (E-2, 04.10). «Все локации» с одним чипом локации, а в депо пусто —
 * «В этой локации машин нет» (/qa 08.10, E1): состояния никто не выбирал, и «Нет
 * машин в этом состоянии» читалось как чужой фильтр. Со стадией или ⚡ — текст фильтра.
 */
export function fleetEmptyKey(
  total: number,
  f: { stage: string | null; electricOnly: boolean; loc: string | null },
): string {
  if (total === 0) return "noVehicles";
  if (f.loc && !f.stage && !f.electricOnly) return "allLocNoVehiclesHere";
  return f.stage || f.electricOnly || f.loc ? "noVehiclesForFilter" : "noVehicles";
}

/**
 * Адрес `/fleet` с фильтрами по двум осям (стадия и ⚡): меняется только
 * названная ось, другая сохраняется; `null` снимает свою. Один построитель у
 * плиток телефона и дашборда ПК — клик по стадии держит ⚡ и наоборот.
 * Третья ось — локация (`?loc=<депо>`, только «Все локации», 07.10): по тому же
 * правилу; без неё адреса прежние.
 */
export function fleetFilterHref(
  current: { stage: VehicleStageFilter | null; electricOnly: boolean; loc?: string | null },
  next: { stage?: string | null; fuel?: string | null; loc?: string | null },
): string {
  const stage = next.stage !== undefined ? next.stage : current.stage;
  const fuel = next.fuel !== undefined ? next.fuel : current.electricOnly ? "electric" : null;
  const loc = next.loc !== undefined ? next.loc : current.loc ?? null;
  const qs = new URLSearchParams();
  if (stage) qs.set("stage", stage);
  if (fuel) qs.set("fuel", fuel);
  if (loc) qs.set("loc", loc);
  const s = qs.toString();
  return `/fleet${s ? `?${s}` : ""}`;
}

/** Плитка-фильтр дашборда ПК: «Всего» (без фильтра) или стадия. */
export type FleetDashTile = {
  key: VehicleStageFilter | typeof STAGE_FILTER_ALL;
  label: string;
  n: number;
  href: string;
  pressed: boolean;
};

/**
 * Плитки дашборда ПК — те же четыре, что на телефоне (владелец 20.10): «Всего»
 * (число парка; нажата, пока стадия не выбрана, клик снимает стадию), затем три
 * стадии в порядке `VEHICLE_STAGE_FILTERS`. Всего = В работе + Свободна + Дефект.
 * Плитки ⚡ больше нет; адрес `?fuel=electric` по-прежнему понимается (числа по
 * электро-срезу), но сам его никто не ставит.
 *
 * «Все локации»: выбранное депо (`current.loc`) — срез для чисел (как плитки
 * телефона и чипы колонки), и адреса плиток его держат; без депо — весь общий список.
 */
/** Цвет числа плитки парка — как у сотрудников (решение владельца 26.10): «всего» белым,
 *  в работе зелёным, свободна оранжевым (как «отпуск»), дефект красным. Телефон и дашборд ПК
 *  читают одну карту. */
export const FLEET_STAGE_TONE: Record<VehicleStageFilter | typeof STAGE_FILTER_ALL, string> = {
  all: "text-foreground",
  working: "text-success",
  free: "text-warning",
  defect: "text-danger",
};

export function fleetDashTiles(
  cards: { tags: string[] }[],
  current: { stage: VehicleStageFilter | null; electricOnly: boolean; loc?: string | null },
  labels: { stage: Record<VehicleStageFilter, string>; all: string },
): FleetDashTile[] {
  if (current.loc) {
    const tag = locTag(current.loc);
    cards = cards.filter((c) => c.tags.includes(tag));
  }
  const counts = fleetStageCounts(cards, current.electricOnly);
  const total = current.electricOnly ? cards.filter((c) => c.tags.includes(ELECTRIC_TAG)).length : cards.length;
  return [
    { key: STAGE_FILTER_ALL, label: labels.all, n: total, href: fleetFilterHref(current, { stage: null }), pressed: current.stage === null },
    ...VEHICLE_STAGE_FILTERS.map((stage) => {
      const pressed = current.stage === stage;
      return { key: stage, label: labels.stage[stage], n: counts[stage], href: fleetFilterHref(current, { stage: pressed ? null : stage }), pressed };
    }),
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

/**
 * Ссылка на списанную машину — одна и та же строка в архиве страницы и колонки.
 * В общем режиме — вход в депо машины обычной `<a>` (GET с побочным эффектом не
 * должен попасть под предзагрузку) и плашка локации.
 */
export function ArchivedVehicleLink({ row, tz, locale }: { row: ArchivedVehicleRow; tz: string; locale: Locale }) {
  const body = (
    <>
      <p className="truncate text-sm font-extrabold tracking-wide">{row.plate_number}</p>
      <p className="truncate text-xs text-muted-foreground">
        {[
          [row.make, row.model].filter(Boolean).join(" "),
          row.archived_at ? formatDate(row.archived_at, tz, locale) : "",
          row.locationLabel ?? "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </>
  );
  if (row.href?.startsWith("/locations/open")) {
    return (
      <a href={row.href} className="min-w-0">
        {body}
      </a>
    );
  }
  return (
    <Link prefetch={false} href={`/fleet/${row.id}`} className="min-w-0">
      {body}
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
  // Обычный режим — [активная]; общий — депо с правом на автопарк (только отсюда).
  const all = isAllScope(session);
  const orgIds = scopeOrgIds(session, "fleet");
  const headLabel = t(locale, "depotHead");
  const depotNames = new Map(session.depots.map((d) => [d.id, depotLabel(d, headLabel)]));
  const locationOf = (id: string) => (all ? depotNames.get(id) ?? "" : "");
  // Строка активной локации (в «Hauptstandort» — головной) открывается на месте; чужая
  // локация пока через вход в неё (этап 1 спека 2026-10-12, карточка на месте — этап 2).
  const hrefOf = (org: string, id: string) => (all && org !== orgId ? locationsOpenHref(org, `/fleet/${id}`) : `/fleet/${id}`);

  const vehiclesQuery = supabase
    .from("vehicles")
    .select("*")
    .in("organization_id", orgIds)
    .eq("is_archived", false)
    .order("plate_number");

  // Локации компании для подписи фото — в волну (перф 16.10): ответ кэшируется на запрос,
  // и employeePhotoHrefs после волны не ходит за ним отдельной ступенью. Не падает.
  void companyOrgIdsOf(organization);
  // «Сегодня» — в поясе фирмы до волны: от него зависят отсутствия ответственных.
  const today = todayIn(organization.timezone);
  const [{ data: vehicles }, { data: healthRows }, { data: employees }, { data: archivedRows }, { data: tourRows }, rounds, huDues, away] =
    await Promise.all([
      vehiclesQuery,
      supabase.from("vehicle_health").select("*").in("organization_id", orgIds),
      // Работающие сотрудники (и архивные — is_active у них остаётся true) растут
      // без потолка, а во «Все локации» — по всем депо разом: одной выборкой
      // PostgREST молча отдал бы первую тысячу, и у машин дальних водителей
      // пропали бы имя, фото и поиск по водителю (/qa 08.10, T1). Страницами,
      // `id` — устойчивый порядок (как roster-view, 765e9b14).
      readAll((from, to) =>
        supabase
          .from("employees")
          .select("id, full_name, photo_path")
          .in("organization_id", orgIds)
          .eq("is_active", true)
          .order("id")
          .range(from, to),
      ),
      supabase
        .from("vehicles")
        .select("id, plate_number, make, model, archived_at, assigned_employee_id, organization_id")
        .in("organization_id", orgIds)
        .eq("is_archived", true)
        .order("archived_at", { ascending: false }),
      supabase
        .from("tours")
        .select("tour_number, zone, assigned_employee_id")
        .in("organization_id", orgIds)
        .eq("is_active", true),
      // Огнетушители (211) — метка на строке; не прочитали — без метки, список не падает.
      getRoundStateByVehicle(orgIds).catch((): RoundState => ({ fx: new Map(), missing: new Map() })),
      // Срок TÜV (10.12) — тоже метка; не прочитали — без метки.
      getHuDuesByVehicle(orgIds).catch(() => new Map<string, string>()),
      // Ответственный в отпуске или на больничном (05.10): машина «Свободна», но за ним.
      loadDriversAway(session, today),
    ]);
  // На что обратить внимание (10.12): нехватка вещей по последнему обходу, сроки
  // огнетушителя и TÜV — одна метка на машину.
  const issuesOf = (vehicleId: string) =>
    vehicleIssues({
      missing: rounds.missing.get(vehicleId)?.items,
      fxDue: rounds.fx.get(vehicleId),
      huDue: huDues.get(vehicleId),
      today,
    });
  const archived = ((archivedRows as ArchivedVehicleRow[] | null) ?? []).map((a) =>
    all ? { ...a, href: hrefOf(a.organization_id, a.id), locationLabel: locationOf(a.organization_id) } : a,
  );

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
  // Постоянные адреса фото (25.10, employeePhotoHrefs): сверка папки водителя под
  // локациями компании — после переезда фото лежит под старой локацией. В общем
  // режиме строки — только сотрудники депо из scopeOrgIds, той же компании.
  const photoUrls = await employeePhotoHrefs(
    organization,
    employeeRows.filter((e) => assignedIds.has(e.id)),
  );

  // Стадия машины (шесть, для бейджа и «ТО по пробегу») и её плитка-фильтр
  // (три: дефект / в работе / свободна — сервисная стадия решается по водителю).
  const stage6Of = (v: Vehicle): VehicleStage =>
    resolveVehicleStage(
      v.status,
      healthMap.get(v.id)?.health_status ?? "green",
      driverOnDuty(v.assigned_employee_id, away),
      hasServiceBase(v.last_service_odometer),
    );
  const stageOf = (v: Vehicle): VehicleStageFilter =>
    stageToFilter(stage6Of(v), driverOnDuty(v.assigned_employee_id, away));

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
  // Строки списка: просроченный сервис — вверху (владелец 24.11), дальше по госномеру.
  // Только строки: плитки, «Свободна сегодня» и группы дашборда идут по `allVehicles`.
  // Признак — данные ТО, а не метка стадии: машина в ремонте или сломанная с
  // просроченным ТО поднимается тоже (её строка получает вторую, сервисную
  // пометку — `serviceOverdueBesideStage` в `VehicleCard`). Иначе про её ТО никто
  // не узнал бы до конца ремонта.
  // Просроченный огнетушитель — туда же (владелец 30.11): красная метка «Огнетушитель
  // просрочен» в середине парка терялась так же, как сервисная. С 10.12 — и нехватка
  // огнетушителя, сетки или папки водителя, и истёкший TÜV (`liftsToTop`). «Скоро» не поднимаем.
  const listVehicles = liftServiceOverdue(
    allVehicles,
    (v) =>
      isServiceOverdue(healthMap.get(v.id)?.health_status ?? "green", hasServiceBase(v.last_service_odometer)) ||
      liftsToTop(issuesOf(v.id)),
  );
  const cards: FleetRosterCard[] = listVehicles.map((v) => ({
    key: v.id,
    haystack: [
      v.plate_number,
      v.make,
      v.model,
      v.year ?? "",
      driverNameOf(v),
      tourOf(v),
      v.status,
      v.fuel_type ?? "",
      locationOf(v.organization_id),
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
        attention={issuesPill(locale, issuesOf(v.id))}
        driverAwayText={awayTextOf(v)}
        href={hrefOf(v.organization_id, v.id)}
        locationLabel={locationOf(v.organization_id) || undefined}
      />
    ),
    tags: all ? [...fleetTags(stageOf(v), v.fuel_type), locTag(v.organization_id)] : fleetTags(stageOf(v), v.fuel_type),
    orgId: v.organization_id,
  }));

  // Общий режим: чипы — депо с правом (и с нулём), остальные депо метки — строкой.
  const inScope = new Set(orgIds);
  const perDepot = new Map<string, number>();
  for (const v of allVehicles) perDepot.set(v.organization_id, (perDepot.get(v.organization_id) ?? 0) + 1);
  const orgOf = new Map(allVehicles.map((v) => [v.id, v.organization_id]));

  return {
    cards,
    archived,
    electricCount,
    free: freeToday(
      allVehicles.map((v) => ({ id: v.id, plate: v.plate_number, stage: stageOf(v), awayText: awayTextOf(v) })),
      t(locale, "dashNoDriver"),
    ).map((f) => ({ ...f, orgId: orgOf.get(f.id) ?? orgId })),
    stages: allVehicles.map((v) => ({
      id: v.id,
      driverId: v.assigned_employee_id ?? null,
      stage: stageOf(v),
      orgId: v.organization_id,
    })),
    today,
    service: serviceRows(
      allVehicles.map((v) => ({
        id: v.id,
        plate: v.plate_number,
        last_service_odometer: v.last_service_odometer,
        stage: stage6Of(v),
        // Тот же признак, что поднимает строку наверх списка (№31): экран не спорит сам с собой.
        serviceOverdue: isServiceOverdue(healthMap.get(v.id)?.health_status ?? "green", hasServiceBase(v.last_service_odometer)),
      })),
      new Map((healthRows as VehicleHealth[] | null)?.map((h) => [h.id, h.km_until_service]) ?? []),
    ).map((s) => ({ ...s, orgId: orgOf.get(s.id) ?? orgId })),
    locChips: all ? scopeChips(session.depots.filter((d) => inScope.has(d.id)), perDepot, headLabel) : [],
    gaps: scopeGaps(session, "fleet").map((d) => depotLabel(d, headLabel)),
    // Массовый перевод: то же правило, что у одиночного в карточке —
    // админ компании с правом записи и хотя бы двумя локациями. В общем режиме
    // его нет: canWrite — про подписку и режим не учитывает, поэтому явно.
    bulk:
      !all && isAdmin(session) && canWrite(session) && session.depots.length > 1
        ? {
            labels: Object.fromEntries(allVehicles.map((v) => [v.id, v.plate_number])),
            locations: session.depots,
            currentId: orgId,
          }
        : undefined,
  };
});
