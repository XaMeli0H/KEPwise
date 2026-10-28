// src/lib/maintenance/query.ts — чтение ремонтов Веркштата (спек 2026-10-11).
//
// Ремонты принадлежат машине (organization_id), но видны всей фирме (company_id), поэтому
// все выборки идут по `company_id` — активная локация на них не влияет. Машины мастер из
// другого депо не читает напрямую (политика 116 требует членства): номер, марку и локацию
// отдаёт функция `workshop_repair_vehicles`. Растущие таблицы — только `readAll` с
// `.order()` и `.range()`.
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { readAll } from "@/lib/supabase/paged";
import { comparePlates } from "@/lib/fleet/sort";
import type {
  Repair,
  RepairPart,
  RepairServiceReset,
  RepairStageEvent,
  VehicleStatus,
} from "@/types/database";
import { OPEN_STAGES, type RepairStage } from "@/lib/workshop/repair-stage";
import { repairStatsByYear, repairsOfYear, unknownPriceCount, type VehicleRepairStats } from "@/lib/workshop/repair-stats";
import { cents, partLineCost, repairTotal } from "./calc";
import { takeSegments, type LotSource, type TakeSegment } from "@/lib/workshop/lots";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Сколько id кладём в один `in(...)`: длинный список упирается в длину URL. */
const ID_CHUNK = 150;

/** Ошибка чтения — исключение: частичная выборка с видом полной хуже падения (сумма, остаток). */
function must<T extends { error: { message: string } | null }>(what: string, r: T): T {
  if (r.error) throw new Error(`repairs ${what}: ${r.error.message}`);
  return r;
}

function chunks<T>(list: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Машина фирмы для мастерской — ответ `workshop_repair_vehicles` (248): весь неархивный парк
 * плюс архивные машины, у которых есть ремонты (для подписи в списке; `is_archived = true`).
 */
export type RepairVehicle = {
  vehicleId: string;
  plateNumber: string;
  make: string;
  model: string;
  year: number | null;
  organizationId: string;
  locationLabel: string;
  currentOdometer: number;
  status: VehicleStatus;
  /** Архивная (в т.ч. переданная в связанную фирму): ремонт на ней завести нельзя. Имя — как колонка базы. */
  is_archived: boolean;
};

/** Машины, на которых можно завести ремонт (выбор машины в формах): без архивных. */
export function repairPickerVehicles(vehicles: RepairVehicle[]): RepairVehicle[] {
  return vehicles.filter((v) => !v.is_archived);
}

type RepairVehicleRow = {
  vehicle_id: string;
  plate: string;
  make: string;
  model: string;
  year: number | null;
  organization_id: string;
  location_label: string;
  current_odometer: number;
  status: VehicleStatus;
  is_archived: boolean;
};

/**
 * Машины фирмы для мастерской — через функцию базы (`workshop_repair_vehicles`):
 * мастер из депо Süd видит номер и модель машины депо Nord, хотя `vehicles` ему не читается.
 * Нет права «Мастерская» — база отвечает пустым списком, а не ошибкой: пусто — не сбой.
 */
export async function getRepairVehicles(companyId: string): Promise<RepairVehicle[]> {
  const supabase = await createClient();
  return fetchRepairVehicles(supabase, companyId);
}

async function fetchRepairVehicles(supabase: Supabase, companyId: string): Promise<RepairVehicle[]> {
  const { data, error } = await supabase.rpc("workshop_repair_vehicles", { p_company: companyId });
  if (error) throw new Error(`repairs vehicles: ${error.message}`);
  return ((data ?? []) as RepairVehicleRow[])
    .map((v) => ({
      vehicleId: v.vehicle_id,
      plateNumber: v.plate,
      make: v.make,
      model: v.model,
      year: v.year ?? null,
      organizationId: v.organization_id,
      locationLabel: v.location_label,
      currentOdometer: Number(v.current_odometer),
      status: v.status,
      is_archived: Boolean(v.is_archived),
    }))
    .sort((a, b) => comparePlates(a.plateNumber, b.plateNumber));
}

export type RepairListItem = Repair & {
  plateNumber: string;
  make: string;
  model: string;
  year: number | null;
  locationLabel: string;
  /** Сумма живых запчастей (без убранных). */
  partsCost: number;
  /** Живые запчасти: от них зависит, можно ли удалить новый ремонт. */
  liveParts: number;
  /** Работа + живые запчасти. */
  total: number;
  /** Живые запчасти без известной цены: в `total` они не входят — рядом с суммой стоит пометка. */
  unknownPriceParts: number;
  authorName: string;
};

export type RepairFilters = {
  stage?: RepairStage;
  vehicleId?: string;
  /** Локация машины (organization_id ремонта). */
  orgId?: string;
  /**
   * «На гарантии»: гарантия на работу ещё действует на этот день («сегодня» фирмы, ISO).
   * Не `under_warranty` — та отметка значит «работу не оплачивали» и срока не несёт.
   */
  warrantyValidOn?: string;
};

type PartCostRow = { repair_id: string; quantity: number; unit_price: number; removed_at: string | null; price_known: boolean; line_total: number | null };

const PART_COST_COLUMNS = "repair_id, quantity, unit_price, removed_at, price_known, line_total";

/**
 * Все ремонты фирмы по фильтрам, новые сверху. Отменённые приходят только по `stage: "cancelled"`.
 * `fleet` — уже начатое чтение машин (`getRepairVehicles`): страница читает их и сама, второй
 * вызов функции базы на ту же загрузку не нужен.
 */
export async function getCompanyRepairs(
  companyId: string,
  filters: RepairFilters = {},
  fleet?: Promise<RepairVehicle[]>,
): Promise<RepairListItem[]> {
  const supabase = await createClient();
  const { data: repairs } = must("list", await readAll((from, to) => {
    let q = supabase
      .from("repairs")
      .select("*")
      .eq("company_id", companyId)
      .order("occurred_on", { ascending: false })
      .order("recorded_at", { ascending: false })
      .order("id")
      .range(from, to);
    if (filters.stage) q = q.eq("status", filters.stage);
    else q = q.neq("status", "cancelled");
    if (filters.vehicleId) q = q.eq("vehicle_id", filters.vehicleId);
    if (filters.orgId) q = q.eq("organization_id", filters.orgId);
    // «На гарантии» — только завершённые: у ремонта, возвращённого шагом назад в работу, срок
    // остаётся в строке (его подставит повторное завершение), но гарантия на работу не идёт.
    if (filters.warrantyValidOn) q = q.gte("work_warranty_until", filters.warrantyValidOn).eq("status", "done");
    return q;
  }));
  const list = (repairs ?? []) as Repair[];
  const ids = list.map((r) => r.id);
  const filtered = Boolean(filters.stage || filters.vehicleId || filters.orgId || filters.warrantyValidOn);

  const [parts, vehicles] = await Promise.all([
    filtered ? readPartsFor(supabase, companyId, ids) : readAllParts(supabase, companyId),
    fleet ?? fetchRepairVehicles(supabase, companyId),
  ]);
  const byRepair = new Map<string, PartCostRow[]>();
  for (const p of parts) {
    const cur = byRepair.get(p.repair_id) ?? [];
    cur.push({ ...p, quantity: Number(p.quantity), unit_price: Number(p.unit_price), line_total: p.line_total == null ? null : Number(p.line_total) });
    byRepair.set(p.repair_id, cur);
  }
  const vMap = new Map(vehicles.map((v) => [v.vehicleId, v]));
  const authors = await authorNames(supabase, list.map((r) => r.recorded_by));

  return list.map((r) => {
    const v = vMap.get(r.vehicle_id);
    const own = byRepair.get(r.id) ?? [];
    const labor = Number(r.labor_cost);
    const total = repairTotal(labor, own);
    return {
      ...r,
      labor_cost: labor,
      plateNumber: v?.plateNumber ?? "",
      make: v?.make ?? "",
      model: v?.model ?? "",
      year: v?.year ?? null,
      locationLabel: v?.locationLabel ?? "",
      partsCost: cents(total - labor),
      liveParts: own.filter((p) => !p.removed_at).length,
      total,
      unknownPriceParts: unknownPriceCount(own),
      authorName: authors.get(r.recorded_by) ?? "",
    };
  });
}

/** Открытый ремонт для «Обзора» мастерской: без денег, запчастей и авторов. */
export type OpenRepairRow = Pick<Repair, "id" | "vehicle_id" | "status" | "description" | "recorded_at">;

/**
 * Открытые ремонты фирмы («Новый» и «В работе») — узкое чтение для «Обзора»: завершённые
 * (растущая часть таблицы) и запчасти не нужны, в отличие от `getCompanyRepairs`.
 * Давно открытые сверху.
 */
export async function getCompanyOpenRepairs(companyId: string): Promise<OpenRepairRow[]> {
  const supabase = await createClient();
  const { data } = must("open", await readAll((from, to) =>
    supabase
      .from("repairs")
      .select("id, vehicle_id, status, description, recorded_at")
      .eq("company_id", companyId)
      .in("status", [...OPEN_STAGES])
      .order("recorded_at")
      .order("id")
      .range(from, to),
  ));
  return (data ?? []) as OpenRepairRow[];
}

/**
 * Есть ли у фирмы хоть один ремонт (с отменёнными) и сколько отменённых под фильтром машины
 * и локации. Список без фильтра этапа отменённые не показывает: без этих двух чисел фирма,
 * у которой единственный ремонт отменён, видела «Ремонтов пока нет» без фильтров — и до
 * него было не добраться.
 */
export async function getRepairPresence(
  companyId: string,
  filters: Pick<RepairFilters, "vehicleId" | "orgId"> = {},
): Promise<{ any: boolean; cancelled: number }> {
  const supabase = await createClient();
  let cancelled = supabase
    .from("repairs")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .eq("status", "cancelled");
  if (filters.vehicleId) cancelled = cancelled.eq("vehicle_id", filters.vehicleId);
  if (filters.orgId) cancelled = cancelled.eq("organization_id", filters.orgId);
  const [anyRes, cancelledRes] = await Promise.all([
    supabase.from("repairs").select("id").eq("company_id", companyId).limit(1),
    cancelled,
  ]);
  must("presence", anyRes);
  must("cancelled count", cancelledRes);
  return { any: (anyRes.data ?? []).length > 0, cancelled: cancelledRes.count ?? 0 };
}

async function readAllParts(supabase: Supabase, companyId: string): Promise<PartCostRow[]> {
  const { data } = must("parts", await readAll((from, to) =>
    supabase
      .from("repair_parts")
      .select(PART_COST_COLUMNS)
      .eq("company_id", companyId)
      .order("id")
      .range(from, to),
  ));
  return (data ?? []) as PartCostRow[];
}

async function readPartsFor(supabase: Supabase, companyId: string, repairIds: string[]): Promise<PartCostRow[]> {
  const pages = await Promise.all(
    chunks(repairIds).map((ids) =>
      readAll((from, to) =>
        supabase
          .from("repair_parts")
          .select(PART_COST_COLUMNS)
          .eq("company_id", companyId)
          .in("repair_id", ids)
          .order("id")
          .range(from, to),
      ).then((r) => (must("parts", r).data ?? []) as PartCostRow[]),
    ),
  );
  return pages.flat();
}

export type RepairPartRow = RepairPart & {
  lineTotal: number;
  /** Состав по партиям (279): из каких закупок и почём; пусто у разовой покупки и до покрытия. */
  segments: TakeSegment[];
};

/**
 * Состав строк ремонта по партиям (279): расход каждой запчасти → разборы → партии.
 * Три коротких выборки по id; таблицы растущие — через `readAll`.
 */
async function partSegments(supabase: Supabase, companyId: string, partIds: string[]): Promise<Map<string, TakeSegment[]>> {
  const out = new Map<string, TakeSegment[]>();
  if (partIds.length === 0) return out;
  const { data: outs } = must("part movements", await readAll((from, to) =>
    supabase
      .from("workshop_movements")
      .select("id, repair_part_id, quantity")
      .eq("company_id", companyId)
      .eq("kind", "out")
      .in("repair_part_id", partIds)
      .order("id")
      .range(from, to),
  ));
  const moves = (outs ?? []) as { id: string; repair_part_id: string; quantity: number | string }[];
  if (moves.length === 0) return out;
  const { data: takeRows } = must("part takes", await readAll((from, to) =>
    supabase
      .from("workshop_lot_takes")
      .select("id, lot_id, movement_id, quantity, direction")
      .eq("company_id", companyId)
      .in("movement_id", moves.map((m) => m.id))
      .order("created_at")
      .order("id")
      .range(from, to),
  ));
  const takes = ((takeRows ?? []) as { id: string; lot_id: string; movement_id: string; quantity: number | string; direction: "take" | "return" }[])
    .map((t) => ({ ...t, quantity: Number(t.quantity) }));
  const lotIds = [...new Set(takes.map((t) => t.lot_id))];
  const lots = new Map<string, LotSource>();
  if (lotIds.length) {
    const { data: lotRows } = must("part lots", await readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("id, quantity, unit_price, occurred_on, created_at, supplier, is_adjustment")
        .eq("company_id", companyId)
        .in("id", lotIds)
        .order("id")
        .range(from, to),
    ));
    for (const l of (lotRows ?? []) as { id: string; quantity: number | string; unit_price: number | string | null; occurred_on: string; created_at: string; supplier: string; is_adjustment: boolean }[]) {
      lots.set(l.id, {
        id: l.id,
        quantity: Number(l.quantity),
        unit_price: l.unit_price == null ? null : Number(l.unit_price),
        occurred_on: l.occurred_on,
        created_at: l.created_at,
        supplier: l.supplier ?? "",
        is_adjustment: Boolean(l.is_adjustment),
      });
    }
  }
  for (const m of moves) out.set(m.repair_part_id, takeSegments({ id: m.id, quantity: Number(m.quantity) }, takes, lots));
  return out;
}

export type RepairResetRow = RepairServiceReset & { itemTitle: string };

export type RepairEventRow = RepairStageEvent & { actorName: string };

export type RepairDetail = {
  repair: Repair & { authorName: string };
  parts: RepairPartRow[];
  events: RepairEventRow[];
  /** Пункты регламента, которые закрыл ремонт (откатанные — с `reverted_at`). */
  resets: RepairResetRow[];
  vehicle: RepairVehicle | null;
  partsCost: number;
  total: number;
};

/** Ремонт целиком: запчасти, журнал этапов, сброшенные пункты регламента, машина. */
export async function getRepair(companyId: string, repairId: string): Promise<RepairDetail | null> {
  const supabase = await createClient();
  const { data: repair, error: repairError } = await supabase
    .from("repairs")
    .select("*")
    .eq("company_id", companyId)
    .eq("id", repairId)
    .maybeSingle();
  // Нет строки — null («ремонта нет»); сбой базы — исключение, а не «не найден».
  if (repairError) throw new Error(`repairs detail: ${repairError.message}`);
  if (!repair) return null;

  const [parts, events, resets, vehicles] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("repair_parts")
        .select("*")
        .eq("company_id", companyId)
        .eq("repair_id", repairId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      supabase
        .from("repair_stage_events")
        .select("*")
        .eq("company_id", companyId)
        .eq("repair_id", repairId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      supabase
        .from("repair_service_resets")
        .select("*")
        .eq("company_id", companyId)
        .eq("repair_id", repairId)
        .order("applied_at")
        .order("id")
        .range(from, to),
    ),
    fetchRepairVehicles(supabase, companyId),
  ]);

  must("parts", parts);
  must("events", events);
  must("resets", resets);
  const resetList = (resets.data ?? []) as RepairServiceReset[];
  const itemTitles = new Map<string, string>();
  const itemIds = [...new Set(resetList.map((r) => r.item_id))];
  if (itemIds.length) {
    const { data: items, error: itemsError } = await supabase
      .from("service_plan_items")
      .select("id, title")
      .eq("company_id", companyId)
      .in("id", itemIds)
      .limit(500);
    if (itemsError) throw new Error(`repairs plan items: ${itemsError.message}`);
    for (const i of items ?? []) itemTitles.set(i.id as string, (i.title as string) ?? "");
  }
  const eventList = (events.data ?? []) as RepairStageEvent[];
  // Состав по партиям — только у запчастей со склада (разовая покупка партий не имеет).
  const segmentsByPart = await partSegments(
    supabase,
    companyId,
    ((parts.data ?? []) as RepairPart[]).filter((p) => p.source === "stock").map((p) => p.id),
  );
  const authors = await authorNames(supabase, [
    (repair as Repair).recorded_by,
    ...eventList.map((e) => e.actor_id),
    ...((parts.data ?? []) as RepairPart[]).map((p) => p.created_by),
  ]);

  const partRows = ((parts.data ?? []) as RepairPart[]).map((p) => ({
    ...p,
    quantity: Number(p.quantity),
    unit_price: Number(p.unit_price),
    line_total: Number(p.line_total),
    lineTotal: partLineCost({ quantity: Number(p.quantity), unit_price: Number(p.unit_price), line_total: Number(p.line_total) }),
    segments: segmentsByPart.get(p.id) ?? [],
  }));
  const labor = Number((repair as Repair).labor_cost);
  const total = repairTotal(labor, partRows);
  return {
    repair: {
      ...(repair as Repair),
      labor_cost: labor,
      authorName: authors.get((repair as Repair).recorded_by) ?? "",
    },
    parts: partRows,
    events: eventList.map((e) => ({ ...e, actorName: authors.get(e.actor_id) ?? "" })),
    resets: resetList.map((r) => ({ ...r, itemTitle: itemTitles.get(r.item_id) ?? "" })),
    vehicle: vehicles.find((v) => v.vehicleId === (repair as Repair).vehicle_id) ?? null,
    partsCost: cents(total - labor),
    total,
  };
}

// ── Карточка машины ──────────────────────────────────────────────────────────

export type VehicleOpenRepair = {
  id: string;
  description: string;
  status: RepairStage;
  createdByName: string;
  recordedAt: string;
  isMine: boolean;
  canDelete: boolean;
};

/**
 * Открытые ремонты машины для блока «Открытый ремонт» (видят `fleet` и `maintenance`).
 * Через функцию базы: человек с одним «Автопарком» таблицу `repairs` не читает.
 */
export async function getVehicleOpenRepairs(vehicleId: string): Promise<VehicleOpenRepair[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("vehicle_open_repairs", { p_vehicle: vehicleId });
  if (error) throw new Error(`repairs open: ${error.message}`);
  return ((data ?? []) as {
    id: string;
    description: string;
    status: RepairStage;
    created_by_name: string | null;
    recorded_at: string;
    is_mine: boolean;
    can_delete: boolean;
  }[]).map((r) => ({
    id: r.id,
    description: r.description,
    status: r.status,
    createdByName: r.created_by_name ?? "",
    recordedAt: r.recorded_at,
    isMine: r.is_mine,
    canDelete: r.can_delete,
  }));
}

export type VehicleRepairHistoryRow = {
  id: string;
  occurredOn: string;
  description: string;
  status: RepairStage;
  kind: "repair" | "recorded";
};

/** Строки «ремонт» в истории машины: дата, суть, этап (видят все с историей машины). */
export async function getVehicleRepairHistory(vehicleId: string): Promise<VehicleRepairHistoryRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("vehicle_repair_history", { p_vehicle: vehicleId });
  if (error) throw new Error(`repairs history: ${error.message}`);
  return ((data ?? []) as {
    id: string;
    occurred_on: string;
    description: string;
    status: RepairStage;
    kind: "repair" | "recorded";
  }[]).map((r) => ({
    id: r.id,
    occurredOn: r.occurred_on,
    description: r.description,
    status: r.status,
    kind: r.kind,
  }));
}

export type { VehicleRepairStats } from "@/lib/workshop/repair-stats";

/** Статистика расходов по машине за год (переехала из карточки машины в список ремонтов). */
export async function getVehicleRepairStats(
  companyId: string,
  vehicleId: string,
  year: number,
): Promise<VehicleRepairStats> {
  const supabase = await createClient();
  const { data: repairs } = must("stats", await readAll((from, to) =>
    supabase
      .from("repairs")
      .select("id, occurred_on, labor_cost")
      .eq("company_id", companyId)
      .eq("vehicle_id", vehicleId)
      .neq("status", "cancelled")
      .order("occurred_on", { ascending: false })
      .order("id")
      .range(from, to),
  ));
  const list = (repairs ?? []) as { id: string; occurred_on: string; labor_cost: number }[];
  const parts = await readPartsFor(supabase, companyId, repairsOfYear(list, year).map((r) => r.id));
  const byRepair = new Map<string, PartCostRow[]>();
  for (const p of parts) {
    const cur = byRepair.get(p.repair_id) ?? [];
    cur.push({ ...p, quantity: Number(p.quantity), unit_price: Number(p.unit_price), line_total: p.line_total == null ? null : Number(p.line_total) });
    byRepair.set(p.repair_id, cur);
  }
  return repairStatsByYear(list, byRepair, year);
}
