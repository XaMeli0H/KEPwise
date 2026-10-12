// «Обзор» мастерской — ЧИСТАЯ логика (спек 2026-10-12, § 9 главнее остального).
//
// Из уже прочитанных ремонтов, машин, позиций склада, регламента и оборудования собирает
// плитки и строки блоков. Своих правил здесь НЕТ: этап ремонта — `repair-stage`, «давно
// открыт» — `repairs-list`, закупка — `needsRestock`, срок ТО — `dueFor`, UVV — готовое
// `uvv` из `getEquipmentList` (`uvvState` поверх `liveChecks`). Число на обзоре и в разделе
// расходиться не должно — поэтому здесь только отбор, порядок и подписи.
import type { ServicePlanItem, VehicleServicePoint, VehicleStatus, WorkshopItemUnit } from "@/types/database";
import { daysUntil, isStockMismatch, needsRestock, type UvvState } from "./logic";
import { isOpenStage, type RepairStage } from "./repair-stage";
import { openDays, STALE_OPEN_DAYS } from "./repairs-list";
import {
  dueFor,
  itemAppliesTo,
  rangedItemsWithoutYear,
  SERVICE_SOON_DAYS,
  SERVICE_SOON_KM,
  type DueSeverity,
} from "./service-plan";

/** Строк в блоке на компьютере; остальное — «ещё N» ссылкой в раздел. На телефоне — все. */
export const OVERVIEW_ROW_LIMIT = 8;

/** Машина фирмы в том виде, как её отдаёт `workshop_repair_vehicles` (`RepairVehicle`). */
export type OvVehicle = {
  vehicleId: string;
  plateNumber: string;
  fleetNumber: string;
  organizationId: string;
  locationLabel: string;
  make: string;
  model: string;
  year: number | null;
  currentOdometer: number;
  status: VehicleStatus;
  is_archived: boolean;
};

/** Ремонт для обзора: без денег и запчастей. */
export type OvRepair = {
  id: string;
  vehicle_id: string;
  status: RepairStage;
  description: string;
  recorded_at: string;
};

/**
 * Локаций у машин фирмы больше одной — тогда подпись машины несёт локацию. Архивные машины
 * не считаются: локация, где осталась одна списанная машина, подписи не нужна.
 */
export function manyLocations(vehicles: Pick<OvVehicle, "organizationId" | "is_archived">[]): boolean {
  return new Set(vehicles.filter((v) => !v.is_archived).map((v) => v.organizationId)).size > 1;
}

/**
 * Вторая часть подписи машины: «№ 12 · Nord». Одна на «Регламент» и «Обзор» (255): номер
 * парка уникален в депо, а не в фирме, поэтому главная подпись — госномер.
 */
export function vehicleSubLabel(v: Pick<OvVehicle, "fleetNumber" | "locationLabel">, many: boolean): string {
  return [v.fleetNumber ? `№ ${v.fleetNumber}` : "", many ? v.locationLabel : ""].filter(Boolean).join(" · ");
}

export type RepairRow = {
  id: string;
  plate: string;
  sub: string;
  description: string;
  stage: RepairStage;
  /** Сколько дней открыт — от `recorded_at`, как в списке ремонтов. */
  days: number;
  /** С порога списка ремонтов (14 дней) — жёлтым. */
  stale: boolean;
};

/** «В ремонте сейчас»: открытые ремонты; «В работе» выше «Новых», внутри — давно открытые сверху. */
export function repairRows(
  repairs: OvRepair[],
  vehicles: OvVehicle[],
  today: string,
  /** Пояс фирмы: день записи ремонта считается в нём, как и `today`. */
  tz: string | null | undefined,
): RepairRow[] {
  const many = manyLocations(vehicles);
  const byId = new Map(vehicles.map((v) => [v.vehicleId, v]));
  return repairs
    .filter((r) => isOpenStage(r.status))
    .sort(
      (a, b) =>
        Number(b.status === "in_progress") - Number(a.status === "in_progress") ||
        a.recorded_at.localeCompare(b.recorded_at) ||
        a.id.localeCompare(b.id),
    )
    .map((r) => {
      const v = byId.get(r.vehicle_id);
      const days = openDays(r.recorded_at, today, tz);
      return {
        id: r.id,
        plate: v?.plateNumber ?? "",
        sub: v ? vehicleSubLabel(v, many) : "",
        description: r.description,
        stage: r.status,
        days,
        stale: days >= STALE_OPEN_DAYS,
      };
    });
}

/**
 * «Сломаны, ремонт не заведён» (§ 9.1): неархивная машина «Сломана» или «На ремонте», у
 * которой нет открытого ремонта. Сюда попадают только статусы, поставленные вручную в
 * «Автопарке»: закрытие ремонта само возвращает машину «На базу» (248).
 */
export function brokenWithoutRepair<V extends Pick<OvVehicle, "vehicleId" | "status" | "is_archived">>(
  vehicles: V[],
  repairs: Pick<OvRepair, "vehicle_id" | "status">[],
): V[] {
  const open = new Set(repairs.filter((r) => isOpenStage(r.status)).map((r) => r.vehicle_id));
  return vehicles.filter(
    (v) =>
      !v.is_archived &&
      (v.status === "out_of_service" || v.status === "in_maintenance") &&
      !open.has(v.vehicleId),
  );
}

/** Числа трёх плиток из ремонтов и машин; четвёртая («Закупить») — длина `restockBlock().rows`. */
export function overviewCounts(
  repairs: Pick<OvRepair, "vehicle_id" | "status">[],
  vehicles: Pick<OvVehicle, "vehicleId" | "status" | "is_archived">[],
): { fresh: number; inProgress: number; broken: number } {
  return {
    fresh: repairs.filter((r) => r.status === "new").length,
    inProgress: repairs.filter((r) => r.status === "in_progress").length,
    broken: brokenWithoutRepair(vehicles, repairs).length,
  };
}

/** Позиция склада в том виде, как её отдаёт `getStockOverview().items` (уже без архивных). */
export type OvStockItem = {
  id: string;
  name: string;
  part_number: string;
  unit: WorkshopItemUnit;
  min_quantity: number;
  balance: number;
  lastUnitPrice: number | null;
  lastSupplier: string;
};

export type RestockRow = {
  id: string;
  name: string;
  partNumber: string;
  unit: WorkshopItemUnit;
  balance: number;
  min: number;
  /** Остаток в минусе — «остаток не сходится», как на складе. */
  mismatch: boolean;
  lastUnitPrice: number | null;
  lastSupplier: string;
};

/**
 * «Стоит закупить»: позиции по `needsRestock`. Сверху минус, затем ноль, затем по доле
 * остатка от минимума. Пусто бывает двух видов: «всё в наличии» честно только тогда, когда
 * минимум задан хотя бы у одной позиции, — иначе блок соврал бы, что закупать нечего.
 */
export function restockBlock(items: OvStockItem[]): {
  rows: RestockRow[];
  empty: "all_in_stock" | "no_minimums" | null;
} {
  const group = (i: OvStockItem) => (i.balance < 0 ? 0 : i.balance === 0 ? 1 : 2);
  const share = (i: OvStockItem) => (i.min_quantity > 0 ? i.balance / i.min_quantity : 0);
  const rows = items
    .filter((i) => needsRestock(i.balance, i.min_quantity))
    .sort(
      (a, b) =>
        group(a) - group(b) ||
        (group(a) === 0 ? a.balance - b.balance : share(a) - share(b)) ||
        a.name.localeCompare(b.name),
    )
    .map((i) => ({
      id: i.id,
      name: i.name,
      partNumber: i.part_number,
      unit: i.unit,
      balance: i.balance,
      min: i.min_quantity,
      mismatch: isStockMismatch(i.balance),
      lastUnitPrice: i.lastUnitPrice,
      lastSupplier: i.lastSupplier,
    }));
  const empty = rows.length > 0 ? null : items.some((i) => i.min_quantity > 0) ? "all_in_stock" : "no_minimums";
  return { rows, empty };
}

export type ServiceRow = {
  vehicleId: string;
  itemId: string;
  plate: string;
  sub: string;
  title: string;
  severity: Exclude<DueSeverity, "green">;
  /** Остаток по километрам; отрицательный — просрочено. */
  kmLeft: number | null;
  /** Остаток по дням; null — у пункта нет срока по времени. */
  daysLeft: number | null;
  /** По машине открыт ремонт: ТО сбросится при завершении, заодно пора сделать. */
  inRepair: boolean;
};

/**
 * Насколько близок срок — в долях жёлтого порога, чтобы километры и дни сравнивались между
 * собой (2000 км = 30 дней = 1). Берётся меньший из остатков; отрицательное — просрочено.
 */
function closeness(kmLeft: number | null, daysLeft: number | null): number {
  const km = kmLeft == null ? Infinity : kmLeft / SERVICE_SOON_KM;
  const days = daysLeft == null ? Infinity : daysLeft / SERVICE_SOON_DAYS;
  return Math.min(km, days);
}

/**
 * «Ближайшие ТО» (§ 9.6): пары «машина + пункт» с жёлтой и красной степенью из `dueFor`.
 * Красные, затем жёлтые; внутри — по меньшему из остатков, просроченные первыми.
 *
 * Пары, где срок посчитать нельзя (нет исходной точки, точка больше пробега, у машины нет
 * года при пункте с диапазоном лет), в строки не идут — они считаются числом МАШИН для
 * сноски. `anyComputed` — срок посчитан хотя бы у одной пары: без этого «ТО нет» было бы
 * неправдой. Отключённый для машины пункт («не применяется») не считается никуда.
 *
 * `noPairs` — регламент есть, но ни одной пары не образовалось (пункты под другие модели,
 * машин нет, всё отключено): это не «ТО нет», а «регламент не подходит ни одной машине».
 */
export function serviceBlock(o: {
  items: ServicePlanItem[];
  vehicles: OvVehicle[];
  points: VehicleServicePoint[];
  repairs: Pick<OvRepair, "vehicle_id" | "status">[];
  today: string;
}): { rows: ServiceRow[]; uncomputableVehicles: number; anyComputed: boolean; hasPlan: boolean; noPairs: boolean } {
  const items = o.items.filter((i) => !i.archived_at);
  const vehicles = o.vehicles.filter((v) => !v.is_archived);
  const many = manyLocations(vehicles);
  const inRepair = new Set(o.repairs.filter((r) => isOpenStage(r.status)).map((r) => r.vehicle_id));
  const pointOf = new Map(o.points.map((p) => [`${p.vehicle_id}|${p.item_id}`, p]));

  const rows: ServiceRow[] = [];
  const uncomputable = new Set<string>();
  let anyComputed = false;
  let anyPair = false;
  for (const v of vehicles) {
    const lite = { id: v.vehicleId, make: v.make, model: v.model, year: v.year, current_odometer: v.currentOdometer };
    if (rangedItemsWithoutYear(items, lite) > 0) uncomputable.add(v.vehicleId);
    for (const item of items) {
      if (!itemAppliesTo(item, lite)) continue;
      const due = dueFor(item, pointOf.get(`${v.vehicleId}|${item.id}`) ?? null, v.currentOdometer, o.today);
      if (due.state !== "skipped") anyPair = true;
      if (due.state === "not_set" || due.state === "ahead") uncomputable.add(v.vehicleId);
      if (due.state !== "due") continue;
      anyComputed = true;
      if (due.severity === "green") continue;
      rows.push({
        vehicleId: v.vehicleId,
        itemId: item.id,
        plate: v.plateNumber,
        sub: vehicleSubLabel(v, many),
        title: item.title,
        severity: due.severity,
        kmLeft: due.kmLeft,
        daysLeft: due.daysLeft,
        inRepair: inRepair.has(v.vehicleId),
      });
    }
  }
  rows.sort(
    (a, b) =>
      Number(b.severity === "red") - Number(a.severity === "red") ||
      closeness(a.kmLeft, a.daysLeft) - closeness(b.kmLeft, b.daysLeft) ||
      a.plate.localeCompare(b.plate) ||
      a.title.localeCompare(b.title),
  );
  const hasPlan = items.length > 0;
  return {
    rows,
    uncomputableVehicles: uncomputable.size,
    anyComputed,
    hasPlan,
    noPairs: hasPlan && !anyPair && uncomputable.size === 0,
  };
}

/** Часть текста срока ТО: ключ словаря и числа для него (всегда положительные). */
export type DuePart =
  | { key: "wsOvOverBoth" | "wsOvDueInBoth"; km: number; days: number }
  | { key: "wsOvOverKm" | "wsOvDueInKm" | "wsOvOverDays" | "wsOvDueInDays"; n: number }
  | { key: "wsOvKmDue" | "wsOvDueToday" };

/**
 * Текст срока ТО по частям (§ 9.6). Если хотя бы один остаток просрочен или равен нулю —
 * только эти части: «через 1 500 км · просрочено на 35 дн.» читалось как два разных срока,
 * а «через 0 км» — как опечатка. Остатки «через …» — только когда не просрочено ничего.
 */
export function dueParts(kmLeft: number | null, daysLeft: number | null): DuePart[] {
  const kmOver = kmLeft != null && kmLeft <= 0;
  const daysOver = daysLeft != null && daysLeft <= 0;
  if (!kmOver && !daysOver) {
    if (kmLeft != null && daysLeft != null) return [{ key: "wsOvDueInBoth", km: kmLeft, days: daysLeft }];
    if (kmLeft != null) return [{ key: "wsOvDueInKm", n: kmLeft }];
    if (daysLeft != null) return [{ key: "wsOvDueInDays", n: daysLeft }];
    return [];
  }
  if (kmLeft != null && daysLeft != null && kmLeft < 0 && daysLeft < 0) {
    return [{ key: "wsOvOverBoth", km: -kmLeft, days: -daysLeft }];
  }
  const parts: DuePart[] = [];
  if (kmOver) parts.push(kmLeft < 0 ? { key: "wsOvOverKm", n: -kmLeft } : { key: "wsOvKmDue" });
  if (daysOver) parts.push(daysLeft < 0 ? { key: "wsOvOverDays", n: -daysLeft } : { key: "wsOvDueToday" });
  return parts;
}

/** Оборудование в том виде, как его отдаёт `getEquipmentList` (нужная часть `EquipmentRow`). */
export type OvEquipment = { id: string; name: string; status: "active" | "retired"; uvv: UvvState };

type AlertKind = "overdue" | "defect_open" | "first_due" | "due_soon";
const EQUIPMENT_ORDER: AlertKind[] = ["overdue", "defect_open", "first_due", "due_soon"];

export type EquipmentAlertRow = {
  id: string;
  name: string;
  kind: AlertKind;
  /** Дней до срока следующей проверки; отрицательное — просрочена. null — срока нет. */
  days: number | null;
  nextCheckOn: string | null;
  defectOn: string | null;
};

/**
 * «Оборудование»: несписанное, у которого состояние UVV требует внимания. Состояние уже
 * посчитано (`uvv` из `getEquipmentList`) — здесь только отбор и порядок: просрочена →
 * дефект → первая проверка → скоро. Гарантий в обзоре нет.
 *
 * `tracked` — у скольких несписанных единиц задан интервал проверки (`uvv.kind !== "none"`),
 * `untracked` — у скольких нет. Без интервала срок не считается вовсе, поэтому «проверки в
 * порядке» честно только про `tracked`: при нуле блок говорит, что интервал не задан.
 */
export function equipmentBlock(
  equipment: OvEquipment[],
  today: string,
): { rows: EquipmentAlertRow[]; hasEquipment: boolean; tracked: number; untracked: number } {
  const active = equipment.filter((e) => e.status === "active");
  const tracked = active.filter((e) => e.uvv.kind !== "none").length;
  const rows = active
    .flatMap((e) => {
      const kind = EQUIPMENT_ORDER.find((k) => k === e.uvv.kind);
      if (!kind) return [];
      return [
        {
          id: e.id,
          name: e.name,
          kind,
          days: e.uvv.nextCheckOn ? daysUntil(e.uvv.nextCheckOn, today) : null,
          nextCheckOn: e.uvv.nextCheckOn,
          defectOn: e.uvv.defectOn,
        },
      ];
    })
    .sort(
      (a, b) =>
        EQUIPMENT_ORDER.indexOf(a.kind) - EQUIPMENT_ORDER.indexOf(b.kind) ||
        (a.nextCheckOn ?? "9999").localeCompare(b.nextCheckOn ?? "9999") ||
        a.name.localeCompare(b.name),
    );
  return { rows, hasEquipment: active.length > 0, tracked, untracked: active.length - tracked };
}

/** Лимит строк блока: `limit = null` — показать все (телефон). */
export function capRows<T>(rows: T[], limit: number | null): { shown: T[]; more: number } {
  if (limit == null || rows.length <= limit) return { shown: rows, more: 0 };
  return { shown: rows.slice(0, limit), more: rows.length - limit };
}
