// I/O-слой мастерской: чтение склада и оборудования одним заходом на страницу.
// Склад и оборудование общие на фирму (246): всё читается по `company_id` (головная
// организация), активная локация на выборки не влияет. Объёмы пилота малы
// (20–30 позиций) — остатки считаем в памяти из журнала.
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { planKey } from "./service-plan";
import { stockBalance, uvvState, type UvvState } from "./logic";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import type {
  CompatibleModel,
  WorkshopEquipment,
  WorkshopEquipmentCheck,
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
  /** Последняя закупочная цена (из прихода) — для оценки стоимости остатка. */
  lastUnitPrice: number | null;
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
}> {
  const supabase = await createClient();
  const [itemsRes, movementsRes, fleet] = await Promise.all([
    supabase
      .from("workshop_items")
      .select("*")
      .eq("company_id", companyId)
      .order("name")
      .order("id"),
    // Журнал движений — растущая таблица: без страниц остаток после тысячной
    // строки считался бы неверно, выглядя целым (M7, 27.09).
    readAll((from, to) =>
      supabase
        .from("workshop_movements")
        .select("item_id, kind, quantity, unit_price, occurred_on")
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
  const byItem = new Map<string, { kind: "in" | "out"; quantity: number }[]>();
  const lastPrice = new Map<string, number>();
  for (const m of movements ?? []) {
    const list = byItem.get(m.item_id) ?? [];
    list.push({ kind: m.kind, quantity: Number(m.quantity) });
    byItem.set(m.item_id, list);
    // движения отсортированы по дате desc — первая встреченная цена прихода = последняя
    if (m.kind === "in" && m.unit_price != null && !lastPrice.has(m.item_id)) {
      lastPrice.set(m.item_id, Number(m.unit_price));
    }
  }
  const rows = ((items ?? []) as WorkshopItem[]).map((it) => ({
    ...it,
    min_quantity: Number(it.min_quantity),
    balance: stockBalance(byItem.get(it.id) ?? []),
    lastUnitPrice: lastPrice.get(it.id) ?? null,
  }));
  return {
    items: rows.filter((r) => !r.archived_at),
    archivedItems: rows.filter((r) => r.archived_at),
    models: distinctModels(fleet),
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
} | null> {
  const supabase = await createClient();
  const [itemRes, movementsRes, fleet] = await Promise.all([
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
  ]);
  // Нет строки — null; сбой базы — исключение, а не «позиции нет».
  const item = must("item", itemRes).data;
  const movements = must("item movements", movementsRes).data;
  if (!item) return null;
  const list = (movements ?? []) as WorkshopMovement[];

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
  };
}

export type EquipmentRow = WorkshopEquipment & {
  lastCheck: WorkshopEquipmentCheck | null;
  /** Срок следующей проверки — от последней ПРОЙДЕННОЙ (M4, 27.09). */
  nextCheckOn: string | null;
  /** Пройдена / дефект открыт / срок — одно правило с напоминаниями (`uvvState`). */
  uvv: UvvState;
  checks: (WorkshopEquipmentCheck & { authorName: string })[];
};

export async function getEquipmentList(companyId: string, tz?: string | null): Promise<EquipmentRow[]> {
  const supabase = await createClient();
  const today = todayIn(tz);
  const [equipmentRes, checksRes] = await Promise.all([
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
  ]);
  const equipment = must("equipment", equipmentRes).data;
  const checks = must("equipment checks", checksRes).data;
  const allChecks = (checks ?? []) as WorkshopEquipmentCheck[];
  const authors = await authorNames(supabase, allChecks.map((c) => c.recorded_by));
  return ((equipment ?? []) as WorkshopEquipment[]).map((eq) => {
    const own = allChecks
      .filter((c) => c.equipment_id === eq.id)
      .map((c) => ({ ...c, authorName: authors.get(c.recorded_by) ?? "" }));
    const last = own[0] ?? null;
    const uvv = uvvState(own, eq.uvv_interval_months, today, eq.created_at ? dateIn(eq.created_at, tz) : null);
    return {
      ...eq,
      purchase_cost: eq.purchase_cost == null ? null : Number(eq.purchase_cost),
      lastCheck: last,
      nextCheckOn: uvv.nextCheckOn,
      uvv,
      checks: own,
    };
  });
}

export type WarrantyEntry = {
  key: string;
  title: string;
  detail: string;
  /** Ключ словаря вида записи; экран ставит его перед `detail`. */
  detailKey?: string;
  until: string;
  href: string;
};

export async function getWarrantyOverview(
  companyId: string,
  /** Документы машин (гарантия дилера, пакеты) лежат на локации; по умолчанию — головная. */
  orgId: string = companyId,
): Promise<{
  works: WarrantyEntry[];
  equipment: WarrantyEntry[];
  /** Гарантия дилера и пакеты обслуживания — документы машин (123). */
  vehicles: WarrantyEntry[];
}> {
  const supabase = await createClient();
  const [repairsRes, equipmentRes, docsRes, repairVehiclesRes] = await Promise.all([
    readAll((from, to) =>
      supabase
        .from("repairs")
        .select("id, description, work_warranty_until, vehicle_id")
        .eq("company_id", companyId)
        .neq("status", "cancelled")
        .not("work_warranty_until", "is", null)
        .order("work_warranty_until")
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("workshop_equipment")
      .select("id, name, warranty_until, status")
      .eq("company_id", companyId)
      .eq("status", "active")
      .not("warranty_until", "is", null)
      .order("warranty_until"),
    readAll((from, to) =>
      supabase
        .from("vehicle_documents")
        .select("id, doc_type, provider, expires_on, vehicle_id, vehicles(plate_number, make, model, is_archived)")
        .eq("organization_id", orgId)
        .in("doc_type", ["warranty", "maintenance_package"])
        .not("expires_on", "is", null)
        .order("expires_on")
        .order("id")
        .range(from, to),
    ),
    // Номер и модель машины чужого депо — функцией базы, не таблицей vehicles.
    supabase.rpc("workshop_repair_vehicles", { p_company: companyId }),
  ]);
  const repairs = must("warranty repairs", repairsRes).data;
  const equipment = must("warranty equipment", equipmentRes).data;
  const vehicleDocs = must("warranty documents", docsRes).data;
  const repairVehicles = must("warranty vehicles", repairVehiclesRes).data;
  type VehicleDocRow = {
    id: string;
    doc_type: "warranty" | "maintenance_package";
    provider: string | null;
    expires_on: string;
    vehicle_id: string;
    vehicles: { plate_number: string; make: string; model: string; is_archived: boolean } | null;
  };
  type RepairRow = {
    id: string;
    description: string;
    work_warranty_until: string;
    vehicle_id: string;
  };
  const labelByVehicle = new Map(
    ((repairVehicles ?? []) as { vehicle_id: string; plate: string; make: string; model: string }[]).map((v) => [
      v.vehicle_id,
      `${v.plate} · ${v.make} ${v.model}`,
    ]),
  );
  return {
    works: ((repairs ?? []) as unknown as RepairRow[]).map((r) => ({
      key: `repair-${r.id}`,
      title: labelByVehicle.get(r.vehicle_id) ?? r.description,
      detail: r.description,
      until: r.work_warranty_until,
      href: `/workshop/repairs/${r.id}`,
    })),
    vehicles: ((vehicleDocs ?? []) as unknown as VehicleDocRow[])
      .filter((d) => !d.vehicles?.is_archived)
      .map((d) => ({
        key: `vdoc-${d.id}`,
        title: d.vehicles ? `${d.vehicles.plate_number} · ${d.vehicles.make} ${d.vehicles.model}` : "",
        // Вид документа — ключом словаря (L, 27.09): немецкое слово на всех
        // локалях было захардкожено; экран переводит `detailKey`.
        detail: d.provider ?? "",
        detailKey: d.doc_type === "warranty" ? "vdocWarranty" : "vdocMaintenancePackage",
        until: d.expires_on,
        href: `/fleet/${d.vehicle_id}`,
      })),
    equipment: ((equipment ?? []) as { id: string; name: string; warranty_until: string }[]).map(
      (e) => ({
        key: `equipment-${e.id}`,
        title: e.name,
        detail: "",
        until: e.warranty_until,
        href: "/workshop/equipment",
      }),
    ),
  };
}
