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
import { supplierSuggestions } from "./purchases";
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
  /** Последняя закупочная цена: последний приход с ценой, не возврат из ремонта (`lastReceiptPrice`). */
  lastUnitPrice: number | null;
  /** Поставщик последней закупки позиции (252) — подставляется в приход. */
  lastSupplier: string;
};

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
  const [itemsRes, movementsRes, fleet] = await Promise.all([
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
        .select("id, item_id, kind, quantity, unit_price, repair_part_id, reverses_id, occurred_on, supplier")
        .eq("company_id", companyId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readFleetModels(supabase),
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
    });
    byItem.set(m.item_id, list);
  }
  const reversedAll = new Set((movements ?? []).map((m) => m.reverses_id).filter((x): x is string => Boolean(x)));
  const rows = ((items ?? []) as WorkshopItem[]).map((it) => ({
    ...it,
    min_quantity: Number(it.min_quantity),
    balance: stockBalance(byItem.get(it.id) ?? []),
    lastUnitPrice: lastReceiptPrice(byItem.get(it.id) ?? []),
    // Движения — новые сверху: первый неотменённый приход с поставщиком и есть последний.
    lastSupplier:
      (byItem.get(it.id) ?? []).find((m) => m.kind === "in" && m.supplier && !reversedAll.has(m.id))?.supplier ?? "",
  }));
  return {
    items: rows.filter((r) => !r.archived_at),
    archivedItems: rows.filter((r) => r.archived_at),
    models: distinctModels(fleet),
    suppliers: supplierSuggestions(
      [...byItem.values()].flat().filter((m) => m.kind === "in" && m.supplier && !reversedAll.has(m.id)),
    ),
  };
}

export type MovementRow = WorkshopMovement & {
  authorName: string;
  /** Номер машины, если расход ушёл в ремонт; null — приход или свободный расход. */
  vehicleLabel: string | null;
  /** Ремонт, в который ушла запчасть (ссылка на запись); null — без ремонта. */
  repairId: string | null;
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
} | null> {
  const supabase = await createClient();
  const [itemRes, movementsRes, fleet, supplierRes, reversedRes] = await Promise.all([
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
  ]);
  // Нет строки — null; сбой базы — исключение, а не «позиции нет».
  const item = must("item", itemRes).data;
  const movements = must("item movements", movementsRes).data;
  if (!item) return null;
  const list = (movements ?? []) as WorkshopMovement[];
  const reversedIds = new Set(list.map((m) => m.reverses_id).filter((x): x is string => Boolean(x)));

  // Расход в ремонт: запчасть → ремонт → машина. Номер машины чужого депо отдаёт функция
  // базы (workshop_repair_vehicles), не таблица `vehicles`.
  const partIds = [...new Set(list.map((m) => m.repair_part_id).filter((x): x is string => Boolean(x)))];
  const repairByPart = new Map<string, string>();
  const vehicleByRepair = new Map<string, string>();
  const plateByVehicle = new Map<string, string>();
  if (partIds.length) {
    const { data: parts } = must("item parts", await readAll((from, to) =>
      supabase
        .from("repair_parts")
        .select("id, repair_id")
        .eq("company_id", companyId)
        .eq("item_id", itemId)
        .order("id")
        .range(from, to),
    ));
    for (const p of (parts ?? []) as { id: string; repair_id: string }[]) repairByPart.set(p.id, p.repair_id);
    const repairIds = [...new Set(repairByPart.values())];
    for (let i = 0; i < repairIds.length; i += 150) {
      const { data: repairs } = must("item repairs", await readAll((from, to) =>
        supabase
          .from("repairs")
          .select("id, vehicle_id")
          .eq("company_id", companyId)
          .in("id", repairIds.slice(i, i + 150))
          .order("id")
          .range(from, to),
      ));
      for (const r of (repairs ?? []) as { id: string; vehicle_id: string }[]) vehicleByRepair.set(r.id, r.vehicle_id);
    }
    const { data: vehicles, error } = await supabase.rpc("workshop_repair_vehicles", { p_company: companyId });
    if (error) throw new Error(`workshop repair vehicles: ${error.message}`);
    for (const v of (vehicles ?? []) as { vehicle_id: string; plate: string }[]) plateByVehicle.set(v.vehicle_id, v.plate);
  }

  const companyReversed = new Set(
    ((must("item reversed", reversedRes).data ?? []) as { reverses_id: string }[]).map((r) => r.reverses_id),
  );
  const authors = await authorNames(supabase, list.map((m) => m.recorded_by));
  return {
    item: item as WorkshopItem,
    balance: stockBalance(list.map((m) => ({ kind: m.kind, quantity: Number(m.quantity) }))),
    movements: list.map((m) => {
      const repairId = m.repair_part_id ? (repairByPart.get(m.repair_part_id) ?? null) : null;
      const vehicleId = repairId ? vehicleByRepair.get(repairId) : undefined;
      return {
        ...m,
        quantity: Number(m.quantity),
        unit_price: m.unit_price == null ? null : Number(m.unit_price),
        authorName: authors.get(m.recorded_by) ?? "",
        vehicleLabel: vehicleId ? (plateByVehicle.get(vehicleId) ?? null) : null,
        repairId,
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
};

/**
 * Все приходы склада без ремонта (закупки и «остаток / корректировка») вместе с отметкой
 * отмены. Что из этого закупка и что входит в суммы, решает чистая логика
 * (`src/lib/workshop/purchases.ts`) — здесь только чтение.
 */
export async function getPurchases(
  companyId: string,
): Promise<{ rows: PurchaseRow[]; items: WorkshopItem[]; balances: Record<string, number> }> {
  const supabase = await createClient();
  const [itemsRes, movesRes, allRes] = await Promise.all([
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
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("item_id, kind, quantity")
        .eq("company_id", companyId)
        .order("id")
        .range(from, to),
    ),
  ]);
  const byItemMoves = new Map<string, { kind: "in" | "out"; quantity: number }[]>();
  for (const m of (must("purchase balances", allRes).data ?? []) as { item_id: string; kind: "in" | "out"; quantity: number }[]) {
    const list = byItemMoves.get(m.item_id) ?? [];
    list.push({ kind: m.kind, quantity: Number(m.quantity) });
    byItemMoves.set(m.item_id, list);
  }
  const balances = Object.fromEntries([...byItemMoves].map(([id, list]) => [id, stockBalance(list)]));
  const items = (must("purchase items", itemsRes).data ?? []) as WorkshopItem[];
  const moves = (must("purchases", movesRes).data ?? []) as WorkshopMovement[];
  const itemById = new Map(items.map((i) => [i.id, i]));
  const stornoByReceipt = new Map(moves.filter((m) => m.reverses_id).map((m) => [m.reverses_id as string, m]));
  const receipts = moves.filter((m) => m.kind === "in");
  const authors = await authorNames(supabase, [
    ...receipts.map((m) => m.recorded_by),
    ...[...stornoByReceipt.values()].map((m) => m.recorded_by),
  ]);
  return {
    items,
    balances,
    rows: receipts.map((m) => {
      const item = itemById.get(m.item_id);
      const storno = stornoByReceipt.get(m.id);
      return {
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
