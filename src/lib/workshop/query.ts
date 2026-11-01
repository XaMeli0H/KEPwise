// I/O-слой мастерской: чтение склада и оборудования одним заходом на страницу.
// Склад и оборудование общие на фирму (246): всё читается по `company_id` (головная
// организация), активная локация на выборки не влияет. Объёмы пилота малы
// (20–30 позиций) — остатки считаем в памяти из журнала.
import { equipmentFileRows, type EquipmentFileRow } from "./equipment-files";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { planKey } from "./service-plan";
import { lastReceiptPrice, liveChecks, stockBalance, uvvState, type UvvState } from "./logic";
import { isFreeReceipt, supplierSuggestions } from "./purchases";
import {
  itemLotStats,
  liveLots,
  lotBalances,
  lotUsage,
  takeSegments,
  uncoveredQty,
  type LotBalance,
  type LotSource,
  type LotTake,
  type TakeSegment,
} from "./lots";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import type {
  CompatibleModel,
  WorkshopEquipment,
  WorkshopEquipmentCheck,
  WorkshopEquipmentFile,
  WorkshopItem,
  WorkshopMovement,
} from "@/types/database";

/** Ошибка чтения — исключение: остаток по обрезанному журналу выглядел бы полным. */
function must<T extends { error: { message: string } | null }>(what: string, r: T): T {
  if (r.error) throw new Error(`workshop ${what}: ${r.error.message}`);
  return r;
}

export type StockItemRow = WorkshopItem & {
  balance: number;
  /** Последняя закупочная цена — справка («Стоит закупить»); списание и стоимость идут по партиям (279). */
  lastUnitPrice: number | null;
  /** Поставщик последней закупки позиции (252) — подставляется в приход. */
  lastSupplier: string;
  /** Партии с остатком, та, что уйдёт первой, — первая (279). */
  lots: LotBalance[];
  /** Σ остаток партии × её цена. */
  lotsValue: number;
  /** Остаток в партиях без цены — в стоимость не входит. */
  unpricedQty: number;
  /** Ближайшая партия к списанию — её цену видит механик в шторке. */
  nextLot: { unitPrice: number | null; remaining: number } | null;
  /** Цена следующей за ней партии с остатком. */
  nextLotAfter: number | null;
};

type TakeRow = { id: string; lot_id: string; movement_id: string; quantity: number | string; direction: "take" | "return"; item_id: string };

/** Разборы фирмы по позициям (279): таблица растёт — страницами. */
async function readTakes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  companyId: string,
  itemId?: string,
): Promise<Map<string, LotTake[]>> {
  const cols = "id, lot_id, movement_id, quantity, direction, item_id";
  const { data } = must(
    "lot takes",
    itemId
      ? await readAll((from, to) =>
          supabase.from("workshop_lot_takes").select(cols).eq("company_id", companyId).eq("item_id", itemId).order("created_at").order("id").range(from, to),
        )
      : await readAll((from, to) =>
          supabase.from("workshop_lot_takes").select(cols).eq("company_id", companyId).order("created_at").order("id").range(from, to),
        ),
  );
  const byItem = new Map<string, LotTake[]>();
  for (const t of (data ?? []) as TakeRow[]) {
    const list = byItem.get(t.item_id) ?? [];
    list.push({ id: t.id, lot_id: t.lot_id, movement_id: t.movement_id, quantity: Number(t.quantity), direction: t.direction });
    byItem.set(t.item_id, list);
  }
  return byItem;
}

/** Партии позиции из её движений: приходы без ремонта (`isFreeReceipt`), отменённые тоже (остаток у них 0). */
function lotSources(moves: { id: string; kind: "in" | "out"; repair_part_id: string | null; quantity: number; unit_price: number | null; occurred_on: string; created_at: string; supplier: string; is_adjustment: boolean }[]): LotSource[] {
  return moves.filter(isFreeReceipt).map((m) => ({
    id: m.id,
    quantity: m.quantity,
    unit_price: m.unit_price == null ? null : Number(m.unit_price),
    occurred_on: m.occurred_on,
    created_at: m.created_at,
    supplier: m.supplier,
    is_adjustment: m.is_adjustment,
  }));
}

/** Машина для подбора совместимости: марка, модель, год (по ним же сверяет `itemFitsVehicle`). */
export type FleetModelSource = { make: string; model: string; year: number | null };

/** Уникальные модели видимого парка — источник галочек совместимости (с ключами `planKey`). */
export function distinctModels(vehicles: { make: string; model: string }[]): CompatibleModel[] {
  const seen = new Map<string, CompatibleModel>();
  for (const v of vehicles) {
    const make = v.make.trim();
    const model = v.model.trim();
    if (!make || !model) continue;
    const make_key = planKey(make);
    const model_key = planKey(model);
    if (!make_key || !model_key) continue;
    seen.set(`${make_key}|${model_key}`, { make, model, make_key, model_key });
  }
  return [...seen.values()].sort((a, b) => `${a.make} ${a.model}`.localeCompare(`${b.make} ${b.model}`));
}

async function readFleetModels(supabase: Awaited<ReturnType<typeof createClient>>): Promise<FleetModelSource[]> {
  // Видимый парк (RLS: локации, где человек состоит). Источник галочек — не граница
  // доступа: чужие модели остаются в списке совместимости, если уже выбраны.
  const { data } = must("fleet", await readAll((from, to) =>
    supabase
      .from("vehicles")
      .select("id, make, model, year")
      .eq("is_archived", false)
      .order("id")
      .range(from, to),
  ));
  return (data ?? []) as FleetModelSource[];
}

export async function getStockOverview(companyId: string): Promise<{
  items: StockItemRow[];
  archivedItems: StockItemRow[];
  models: CompatibleModel[];
  /** Прежние поставщики фирмы, частые сверху — подсказки в приходе. */
  suppliers: string[];
}> {
  const supabase = await createClient();
  const [itemsRes, movementsRes, fleet, takes] = await Promise.all([
    // Позиции — тоже страницами: каталог склада растёт, а PostgREST отдаёт не больше 1000 строк
    // со статусом 200 (позиции за тысячной молча пропадали бы из склада и из выбора запчасти).
    readAll((from, to) =>
      supabase
        .from("workshop_items")
        .select("*")
        .eq("company_id", companyId)
        .order("name")
        .order("id")
        .range(from, to),
    ),
    // Журнал движений — растущая таблица: без страниц остаток после тысячной
    // строки считался бы неверно, выглядя целым (M7, 27.09).
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("id, item_id, kind, quantity, unit_price, repair_part_id, reverses_id, occurred_on, created_at, supplier, is_adjustment")
        .eq("company_id", companyId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readFleetModels(supabase),
    // Разборы по партиям (279) — той же волной: стоимость склада считается по ним.
    readTakes(supabase, companyId),
  ]);
  const items = must("items", itemsRes).data;
  const movements = must("movements", movementsRes).data;
  type Move = {
    id: string;
    kind: "in" | "out";
    quantity: number;
    unit_price: number | null;
    repair_part_id: string | null;
    reverses_id: string | null;
    supplier: string;
    occurred_on: string;
    created_at: string;
    is_adjustment: boolean;
  };
  // Движения отсортированы новыми сверху — в этом же порядке лежат и по позиции.
  const byItem = new Map<string, Move[]>();
  for (const m of movements ?? []) {
    const list = byItem.get(m.item_id) ?? [];
    list.push({
      id: m.id,
      kind: m.kind,
      quantity: Number(m.quantity),
      unit_price: m.unit_price,
      repair_part_id: m.repair_part_id,
      reverses_id: m.reverses_id,
      supplier: m.supplier ?? "",
      occurred_on: m.occurred_on,
      created_at: m.created_at,
      is_adjustment: Boolean(m.is_adjustment),
    });
    byItem.set(m.item_id, list);
  }
  const reversedAll = new Set((movements ?? []).map((m) => m.reverses_id).filter((x): x is string => Boolean(x)));
  const rows = ((items ?? []) as WorkshopItem[]).map((it) => {
    const moves = byItem.get(it.id) ?? [];
    const lots = liveLots(lotBalances(lotSources(moves), takes.get(it.id) ?? []));
    return {
      ...it,
      min_quantity: Number(it.min_quantity),
      balance: stockBalance(moves),
      lastUnitPrice: lastReceiptPrice(moves),
      // Движения — новые сверху: первый неотменённый приход с поставщиком и есть последний.
      lastSupplier: moves.find((m) => m.kind === "in" && m.supplier && !reversedAll.has(m.id))?.supplier ?? "",
      lots,
      ...itemLotStats(lots),
    };
  });
  return {
    items: rows.filter((r) => !r.archived_at),
    archivedItems: rows.filter((r) => r.archived_at),
    models: distinctModels(fleet),
    suppliers: supplierSuggestions(
      [...byItem.values()].flat().filter((m) => m.kind === "in" && m.supplier && !reversedAll.has(m.id)),
    ),
  };
}

/**
 * Расход в ремонт: запчасть → ремонт → машина. Номер машины чужого депо отдаёт функция
 * базы (workshop_repair_vehicles), не таблица `vehicles`. `itemId` сужает выборку запчастей.
 */
async function repairLabels(
  supabase: Awaited<ReturnType<typeof createClient>>,
  companyId: string,
  partIds: string[],
  itemId?: string,
): Promise<{
  repairByPart: Map<string, string>;
  vehicleByRepair: Map<string, string>;
  plateByVehicle: Map<string, string>;
  occurredByRepair: Map<string, string>;
}> {
  const repairByPart = new Map<string, string>();
  const vehicleByRepair = new Map<string, string>();
  const plateByVehicle = new Map<string, string>();
  const occurredByRepair = new Map<string, string>();
  if (partIds.length) {
    // Запчасти — по id чанками (не все запчасти фирмы): страница «Закупки» зовёт это без позиции.
    for (let i = 0; i < partIds.length; i += 150) {
      const { data: parts } = must("item parts", await readAll((from, to) => {
        let q = supabase.from("repair_parts").select("id, repair_id").eq("company_id", companyId).in("id", partIds.slice(i, i + 150));
        if (itemId) q = q.eq("item_id", itemId);
        return q.order("id").range(from, to);
      }));
      for (const p of (parts ?? []) as { id: string; repair_id: string }[]) repairByPart.set(p.id, p.repair_id);
    }
    const repairIds = [...new Set(repairByPart.values())];
    for (let i = 0; i < repairIds.length; i += 150) {
      const { data: repairs } = must("item repairs", await readAll((from, to) =>
        supabase
          .from("repairs")
          .select("id, vehicle_id, occurred_on")
          .eq("company_id", companyId)
          .in("id", repairIds.slice(i, i + 150))
          .order("id")
          .range(from, to),
      ));
      for (const r of (repairs ?? []) as { id: string; vehicle_id: string; occurred_on: string }[]) {
        vehicleByRepair.set(r.id, r.vehicle_id);
        occurredByRepair.set(r.id, r.occurred_on);
      }
    }
    const { data: vehicles, error } = await supabase.rpc("workshop_repair_vehicles", { p_company: companyId });
    if (error) throw new Error(`workshop repair vehicles: ${error.message}`);
    for (const v of (vehicles ?? []) as { vehicle_id: string; plate: string }[]) plateByVehicle.set(v.vehicle_id, v.plate);
  }
  return { repairByPart, vehicleByRepair, plateByVehicle, occurredByRepair };
}

/** Движение расхода → ремонт и машина: для предупреждения «уже списано N шт в ремонт …» (279). */
export type PartRef = { repairId: string; vehicleLabel: string | null; occurredOn: string };

export type MovementRow = WorkshopMovement & {
  authorName: string;
  /** Номер машины, если расход ушёл в ремонт; null — приход или свободный расход. */
  vehicleLabel: string | null;
  /** Ремонт, в который ушла запчасть (ссылка на запись); null — без ремонта. */
  repairId: string | null;
  /** Состав расхода/возврата по партиям (279); у приходов пусто. */
  segments: TakeSegment[];
  /** У заменённой закупки — когда её исправили (сторно с reason = replaced). */
  replacedOn: string | null;
  /** Эта строка восстановила удалённую закупку (280). */
  restoredOn: string | null;
};

export async function getStockItem(
  companyId: string,
  itemId: string,
): Promise<{
  item: WorkshopItem;
  balance: number;
  movements: MovementRow[];
  models: CompatibleModel[];
  /** Прежние поставщики фирмы (подсказки) и поставщик последней закупки этой позиции. */
  suppliers: string[];
  lastSupplier: string;
  /** Все партии позиции с остатками (279), в порядке FIFO; пустые и отменённые тоже. */
  lots: LotBalance[];
  takes: LotTake[];
  /** Списано без партии (остаток в минусе). */
  uncovered: number;
} | null> {
  const supabase = await createClient();
  const [itemRes, movementsRes, fleet, supplierRes, reversedRes, takesByItem] = await Promise.all([
    supabase
      .from("workshop_items")
      .select("*")
      .eq("company_id", companyId)
      .eq("id", itemId)
      .maybeSingle(),
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("*")
        .eq("company_id", companyId)
        .eq("item_id", itemId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readFleetModels(supabase),
    // Поставщики всей фирмы — для подсказок в приходе (журнал растёт: страницами).
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("id, supplier, occurred_on, quantity, unit_price")
        .eq("company_id", companyId)
        .eq("kind", "in")
        .neq("supplier", "")
        .order("occurred_on", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Отменённые приходы фирмы: опечатку в поставщике подсказывать незачем.
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("reverses_id")
        .eq("company_id", companyId)
        .not("reverses_id", "is", null)
        .order("id")
        .range(from, to),
    ),
    readTakes(supabase, companyId, itemId),
  ]);
  // Нет строки — null; сбой базы — исключение, а не «позиции нет».
  const item = must("item", itemRes).data;
  const movements = must("item movements", movementsRes).data;
  if (!item) return null;
  const list = ((movements ?? []) as WorkshopMovement[]).map((m) => ({
    ...m,
    quantity: Number(m.quantity),
    unit_price: m.unit_price == null ? null : Number(m.unit_price),
  }));
  const reversedIds = new Set(list.map((m) => m.reverses_id).filter((x): x is string => Boolean(x)));
  const takes = takesByItem.get(itemId) ?? [];
  const sources = lotSources(list);
  const lots = lotBalances(sources, takes);
  const lotById = new Map(sources.map((l) => [l.id, l]));
  // Сторно правки (reason = replaced) — не «удалена», а «исправлена»: дата у старой строки.
  const replacedOn = new Map(
    list.filter((m) => m.reverses_id && m.reason === "replaced").map((m) => [m.reverses_id as string, m.occurred_on]),
  );

  const { repairByPart, vehicleByRepair, plateByVehicle } = await repairLabels(
    supabase,
    companyId,
    [...new Set(list.map((m) => m.repair_part_id).filter((x): x is string => Boolean(x)))],
    itemId,
  );

  const companyReversed = new Set(
    ((must("item reversed", reversedRes).data ?? []) as { reverses_id: string }[]).map((r) => r.reverses_id),
  );
  const authors = await authorNames(supabase, list.map((m) => m.recorded_by));
  const balance = stockBalance(list);
  return {
    item: item as WorkshopItem,
    balance,
    lots,
    takes,
    uncovered: uncoveredQty(lots, balance),
    movements: list.map((m) => {
      const repairId = m.repair_part_id ? (repairByPart.get(m.repair_part_id) ?? null) : null;
      const vehicleId = repairId ? vehicleByRepair.get(repairId) : undefined;
      return {
        ...m,
        authorName: authors.get(m.recorded_by) ?? "",
        vehicleLabel: vehicleId ? (plateByVehicle.get(vehicleId) ?? null) : null,
        repairId,
        segments: m.kind === "out" && !m.reverses_id ? takeSegments(m, takes, lotById) : [],
        replacedOn: replacedOn.get(m.id) ?? null,
        restoredOn:
          m.replaces_id && !replacedOn.has(m.replaces_id) && reversedIds.has(m.replaces_id) ? m.created_at.slice(0, 10) : null,
      };
    }),
    models: distinctModels(fleet),
    suppliers: supplierSuggestions(
      ((must("item suppliers", supplierRes).data ?? []) as { id: string; supplier: string; occurred_on: string; quantity: number; unit_price: number | null }[])
        .filter((m) => !companyReversed.has(m.id))
        .map((m) => ({ ...m, quantity: Number(m.quantity), unit_price: m.unit_price == null ? null : Number(m.unit_price) })),
    ),
    // Поставщик последней НЕОТМЕНЁННОЙ закупки: опечатку подставлять незачем.
    lastSupplier: list.find((m) => m.kind === "in" && m.supplier && !reversedIds.has(m.id))?.supplier ?? "",
  };
}

export type PurchaseRow = {
  id: string;
  itemId: string;
  itemName: string;
  partNumber: string;
  unit: WorkshopItem["unit"];
  itemArchived: boolean;
  quantity: number;
  unitPrice: number | null;
  occurredOn: string;
  createdAt: string;
  supplier: string;
  note: string;
  authorName: string;
  /** Приход «остаток / корректировка»: в закупки не входит, но ошибку в нём тоже отменяют. */
  isAdjustment: boolean;
  /** Отменён как ошибка: причина, кто и когда. */
  reversed: { reason: string; authorName: string; occurredOn: string } | null;
  /** Остаток партии (279) и «осталось X из Y» / «ушло всё». */
  remaining: number;
  usage: "untouched" | "partial" | "exhausted";
  /** Эта строка восстановила удалённую закупку (280): дата восстановления = дата записи. */
  restoredOn: string | null;
  /** Приход проведён из загруженного счёта (282): по id открывается файл счёта. */
  invoiceFileId: string | null;
};

/**
 * Все приходы склада без ремонта (закупки и «остаток / корректировка») вместе с отметкой
 * отмены. Что из этого закупка и что входит в суммы, решает чистая логика
 * (`src/lib/workshop/purchases.ts`) — здесь только чтение.
 */
export async function getPurchases(
  companyId: string,
  /** Нужны ссылки «движение → ремонт» (предупреждение перед правкой/удалением): три лишних чтения только по запросу. */
  opts: { refs?: boolean } = {},
): Promise<{
  rows: PurchaseRow[];
  items: WorkshopItem[];
  balances: Record<string, number>;
  /** Разборы фирмы и «движение → ремонт» — для предупреждения перед удалением или правкой (279). */
  takes: LotTake[];
  partByMovement: Map<string, PartRef>;
}> {
  const supabase = await createClient();
  const [itemsRes, movesRes, allRes, takesByItem] = await Promise.all([
    readAll((from, to) =>
      supabase.from("workshop_items").select("*").eq("company_id", companyId).order("name").order("id").range(from, to),
    ),
    // Свободные движения: приходы без ремонта и сторно-списания (остальные расходы не нужны,
    // но отличить сторно в запросе нельзя без второго прохода — фильтруем ниже).
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("*")
        .eq("company_id", companyId)
        .is("repair_part_id", null)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Остаток каждой позиции — по ВСЕМ движениям (и в ремонты): по нему экран предупреждает,
    // что отмена прихода уведёт остаток в минус.
    // Все движения с запчастью ремонта — для «движение → ремонт» в предупреждении (279).
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("id, item_id, kind, quantity, repair_part_id")
        .eq("company_id", companyId)
        .order("id")
        .range(from, to),
    ),
    readTakes(supabase, companyId),
  ]);
  const byItemMoves = new Map<string, { kind: "in" | "out"; quantity: number }[]>();
  const allMoves = (must("purchase balances", allRes).data ?? []) as { id: string; item_id: string; kind: "in" | "out"; quantity: number; repair_part_id: string | null }[];
  for (const m of allMoves) {
    const list = byItemMoves.get(m.item_id) ?? [];
    list.push({ kind: m.kind, quantity: Number(m.quantity) });
    byItemMoves.set(m.item_id, list);
  }
  const balances = Object.fromEntries([...byItemMoves].map(([id, list]) => [id, stockBalance(list)]));
  const items = (must("purchase items", itemsRes).data ?? []) as WorkshopItem[];
  const moves = ((must("purchases", movesRes).data ?? []) as WorkshopMovement[]).map((m) => ({
    ...m,
    quantity: Number(m.quantity),
    unit_price: m.unit_price == null ? null : Number(m.unit_price),
  }));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const stornoByReceipt = new Map(moves.filter((m) => m.reverses_id).map((m) => [m.reverses_id as string, m]));
  // Заменённая закупка (правка 279) в списке не показывается — её место заняла новая строка.
  const replacedIds = new Set(moves.map((m) => m.replaces_id).filter((x): x is string => Boolean(x)));
  const receipts = moves.filter((m) => m.kind === "in" && !replacedIds.has(m.id));
  // Восстановление (280) — замена удалённой: у цели сторно не с кодом 'replaced'.
  const restoredOf = (m: { replaces_id: string | null; created_at: string }) => {
    if (!m.replaces_id) return null;
    const storno = stornoByReceipt.get(m.replaces_id);
    return storno && storno.reason !== "replaced" ? m.created_at.slice(0, 10) : null;
  };
  const takes = [...takesByItem.values()].flat();
  const remainingByLot = new Map<string, number>();
  for (const [itemId, list] of takesByItem) {
    const sources = lotSources(moves.filter((m) => m.item_id === itemId));
    for (const b of lotBalances(sources, list)) remainingByLot.set(b.id, b.remaining);
  }
  // Возвращённую из ремонта запчасть база не отвязывает — в предупреждение она не идёт.
  const returnedParts = new Set(allMoves.filter((m) => m.kind === "in" && m.repair_part_id).map((m) => m.repair_part_id as string));
  const outWithPart = opts.refs ? allMoves.filter((m) => m.kind === "out" && m.repair_part_id && !returnedParts.has(m.repair_part_id)) : [];
  const labels = await repairLabels(supabase, companyId, outWithPart.map((m) => m.repair_part_id as string));
  const partByMovement = new Map<string, PartRef>();
  for (const m of outWithPart) {
    const repairId = labels.repairByPart.get(m.repair_part_id as string);
    if (!repairId) continue;
    const vehicleId = labels.vehicleByRepair.get(repairId);
    partByMovement.set(m.id, {
      repairId,
      vehicleLabel: vehicleId ? (labels.plateByVehicle.get(vehicleId) ?? null) : null,
      occurredOn: labels.occurredByRepair.get(repairId) ?? "",
    });
  }
  const authors = await authorNames(supabase, [
    ...receipts.map((m) => m.recorded_by),
    ...[...stornoByReceipt.values()].map((m) => m.recorded_by),
  ]);
  return {
    items,
    balances,
    takes,
    partByMovement,
    rows: receipts.map((m) => {
      const item = itemById.get(m.item_id);
      const storno = stornoByReceipt.get(m.id);
      const remaining = remainingByLot.get(m.id) ?? m.quantity;
      return {
        remaining,
        usage: lotUsage({ quantity: m.quantity, remaining }),
        restoredOn: restoredOf(m),
        invoiceFileId: m.invoice_file_id ?? null,
        id: m.id,
        itemId: m.item_id,
        itemName: item?.name ?? "",
        partNumber: item?.part_number ?? "",
        unit: item?.unit ?? "pcs",
        itemArchived: Boolean(item?.archived_at),
        quantity: Number(m.quantity),
        unitPrice: m.unit_price == null ? null : Number(m.unit_price),
        occurredOn: m.occurred_on,
        createdAt: m.created_at,
        supplier: m.supplier ?? "",
        note: m.note,
        authorName: authors.get(m.recorded_by) ?? "",
        isAdjustment: Boolean(m.is_adjustment),
        reversed: storno
          ? { reason: storno.reason, authorName: authors.get(storno.recorded_by) ?? "", occurredOn: storno.occurred_on }
          : null,
      };
    }),
  };
}

export type EquipmentRow = WorkshopEquipment & {
  lastCheck: WorkshopEquipmentCheck | null;
  /** Срок следующей проверки — от последней ПРОЙДЕННОЙ (M4, 27.09). */
  nextCheckOn: string | null;
  /** Пройдена / дефект открыт / срок — одно правило с напоминаниями (`uvvState`). */
  uvv: UvvState;
  /**
   * Журнал для экрана: живые проверки и отменённые (зачёркнуты, с `voided`). Самих строк-отмен
   * здесь нет — они свёрнуты в `voided` своей цели.
   */
  checks: (WorkshopEquipmentCheck & { authorName: string; voided: CheckVoid | null })[];
  /** Сколько проверок в расчёте (без отменённых). */
  liveCount: number;
  /** Документы покупки (256): по порядку загрузки, отменённые — с `voided`. */
  files: EquipmentFileRow[];
};

/** Отмена ошибочной проверки (255): когда, почему и кто. */
export type CheckVoid = { on: string; reason: string; authorName: string };

export async function getEquipmentList(companyId: string, tz?: string | null): Promise<EquipmentRow[]> {
  const supabase = await createClient();
  const today = todayIn(tz);
  const [equipmentRes, checksRes, filesRes] = await Promise.all([
    supabase
      .from("workshop_equipment")
      .select("*")
      .eq("company_id", companyId)
      .order("status")
      .order("name")
      .order("id"),
    // Журнал проверок растёт годами: страницами, иначе за тысячей строк у части
    // оборудования «последняя проверка» молча пропадала бы (M7, 27.09).
    readAll((from, to) =>
      supabase
        .from("workshop_equipment_checks")
        .select("*")
        .eq("company_id", companyId)
        .order("checked_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    // Журнал файлов тоже только растёт — страницами, как проверки.
    readAll((from, to) =>
      supabase
        .from("workshop_equipment_files")
        .select("*")
        .eq("company_id", companyId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);
  const equipment = must("equipment", equipmentRes).data;
  const checks = must("equipment checks", checksRes).data;
  const allChecks = (checks ?? []) as WorkshopEquipmentCheck[];
  const allFiles = (must("equipment files", filesRes).data ?? []) as WorkshopEquipmentFile[];
  const authors = await authorNames(supabase, [...allChecks, ...allFiles].map((c) => c.recorded_by));
  return ((equipment ?? []) as WorkshopEquipment[]).map((eq) => {
    const own = allChecks.filter((c) => c.equipment_id === eq.id);
    // В расчёт идут только живые проверки (255): ни отмена, ни отменённая срок не двигают.
    const live = liveChecks(own);
    const voidOf = new Map(own.filter((c) => c.voids_id).map((c) => [c.voids_id as string, c]));
    const shown = own
      .filter((c) => !c.voids_id)
      .map((c) => {
        const v = voidOf.get(c.id);
        return {
          ...c,
          authorName: authors.get(c.recorded_by) ?? "",
          voided: v
            ? { on: dateIn(v.created_at, tz), reason: v.note, authorName: authors.get(v.recorded_by) ?? "" }
            : null,
        };
      });
    const last = live[0] ?? null;
    const uvv = uvvState(live, eq.uvv_interval_months, today, eq.created_at ? dateIn(eq.created_at, tz) : null);
    return {
      ...eq,
      purchase_cost: eq.purchase_cost == null ? null : Number(eq.purchase_cost),
      lastCheck: last,
      nextCheckOn: uvv.nextCheckOn,
      uvv,
      checks: shown,
      liveCount: live.length,
      files: equipmentFileRows(
        allFiles.filter((f) => f.equipment_id === eq.id),
        (ts) => dateIn(ts, tz),
        (id) => authors.get(id) ?? "",
      ),
    };
  });
}
