// Загрузка «Обзора» мастерской — одной волной: все чтения стартуют до первого await,
// блоки обзора ждут только свои обещания (каждый — в своём Suspense). Данные — по фирме
// целиком (`workshopCompanyId`), активная локация и режим «Все локации» не влияют.
//
// Новых правил и новых запросов «сбоку» здесь нет: открытые ремонты — узкое чтение рядом с
// `getCompanyRepairs`, машины — функция базы `workshop_repair_vehicles` (мастер одного депо
// видит машины всех депо фирмы), склад — `getStockOverview`, регламент и точки — как на
// вкладке «Регламент», оборудование — `getEquipmentList` (UVV уже посчитан).
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import {
  getCompanyOpenRepairs,
  getRepairVehicles,
  type OpenRepairRow,
  type RepairVehicle,
} from "@/lib/maintenance/query";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import { getEquipmentList, getStockOverview, type EquipmentRow, type StockItemRow } from "./query";
import { workshopCompanyId } from "./require-server";

export type WorkshopOverviewLoad = {
  /** «Сегодня» фирмы (её часовой пояс) — одно на все блоки. */
  today: string;
  /** Пояс фирмы — день записи ремонта считается в нём же. */
  timezone: string | null;
  repairs: Promise<OpenRepairRow[]>;
  vehicles: Promise<RepairVehicle[]>;
  /** Неархивные позиции склада с остатком, последней ценой и поставщиком. */
  stock: Promise<StockItemRow[]>;
  plan: Promise<{ items: ServicePlanItem[]; points: VehicleServicePoint[] }>;
  equipment: Promise<EquipmentRow[]>;
};

/** Регламент и исходные точки фирмы. Сбой — исключение: пустой регламент при сбое соврал бы «не заведён». */
async function readServicePlan(companyId: string): Promise<{ items: ServicePlanItem[]; points: VehicleServicePoint[] }> {
  const supabase = await createClient();
  const [itemsRes, pointsRes] = await Promise.all([
    readAll<ServicePlanItem>((from, to) =>
      supabase.from("service_plan_items").select("*").eq("company_id", companyId).order("make").order("id").range(from, to),
    ),
    readAll<VehicleServicePoint>((from, to) =>
      supabase
        .from("vehicle_service_points")
        .select("*")
        .eq("company_id", companyId)
        .order("vehicle_id")
        .order("item_id")
        .range(from, to),
    ),
  ]);
  if (itemsRes.error) throw new Error(`workshop overview plan items: ${itemsRes.error.message}`);
  if (pointsRes.error) throw new Error(`workshop overview plan points: ${pointsRes.error.message}`);
  return { items: itemsRes.data ?? [], points: pointsRes.data ?? [] };
}

/**
 * Старт всех чтений обзора. Не `await`: вызывающий получает обещания сразу, заголовок и
 * разделы страницы не ждут данных. Отказ одного чтения остаётся в своём обещании — его
 * ловит блок (`settle`), остальные блоки рисуются.
 */
export function loadWorkshopOverview(session: OrgSessionContext): WorkshopOverviewLoad {
  const companyId = workshopCompanyId(session);
  const tz = session.organization.timezone;
  const load: WorkshopOverviewLoad = {
    today: todayIn(tz),
    timezone: tz ?? null,
    repairs: getCompanyOpenRepairs(companyId),
    vehicles: getRepairVehicles(companyId),
    stock: getStockOverview(companyId).then((o) => o.items),
    plan: readServicePlan(companyId),
    equipment: getEquipmentList(companyId, tz),
  };
  // Отказ, которого блок ещё не дождался, не должен стать «необработанным отказом».
  for (const p of [load.repairs, load.vehicles, load.stock, load.plan, load.equipment]) p.catch(() => {});
  return load;
}
