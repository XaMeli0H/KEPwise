// Слот форм на странице списка ремонтов: ?new=1 — «Добавить ремонт», ?recorded=1 —
// «Записать выполненную работу». Серверный: для второй формы подгружает склад и регламент,
// сам решает по праву на мастерскую фирмы (адрес можно набрать руками без кнопки).
import { todayIn } from "@/lib/i18n/datetime";
import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { repairPickerVehicles, type RepairVehicle } from "@/lib/maintenance/query";
import { getStockOverview } from "@/lib/workshop/query";
import { workshopPageRights } from "@/lib/workshop/require-server";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import { RepairFormsHost } from "./repair-forms-host";

export interface RepairFormsSlotProps {
  /** Какую форму открыть: «Добавить ремонт» (?new=1) или «Записать выполненную работу» (?recorded=1). */
  open: "new" | "recorded" | null;
  /** Машина из ?vehicle= — подставляется в форму. */
  defaultVehicleId?: string;
  /** Машины фирмы (`workshop_repair_vehicles`: весь неархивный парк и архивные с ремонтами) — в форму идут только неархивные. */
  vehicles: RepairVehicle[];
}

export async function RepairFormsSlot({ open, defaultVehicleId, vehicles }: RepairFormsSlotProps) {
  if (!open) return null;
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return null;
  const rights = await workshopPageRights(session);
  // Кнопки на странице уже скрыты без права; адрес, набранный руками, форму не открывает.
  if (!rights.edit) return null;

  // Архивные машины (они в списке ради подписи) в выбор не попадают: ремонт на них завести нельзя.
  const formVehicles = repairPickerVehicles(vehicles).map((v) => ({
    vehicleId: v.vehicleId,
    plateNumber: v.plateNumber,
    make: v.make,
    model: v.model,
    year: v.year,
    currentOdometer: v.currentOdometer,
    status: v.status,
  }));

  let planItems: ServicePlanItem[] = [];
  let points: VehicleServicePoint[] = [];
  let stock: StockPartOption[] = [];
  if (open === "recorded") {
    const supabase = await createClient();
    const [overview, itemsRes, pointsRes] = await Promise.all([
      getStockOverview(rights.companyId),
      readAll<ServicePlanItem>((from, to) =>
        supabase.from("service_plan_items").select("*").eq("company_id", rights.companyId).order("make").order("id").range(from, to),
      ),
      readAll<VehicleServicePoint>((from, to) =>
        supabase
          .from("vehicle_service_points")
          .select("*")
          .eq("company_id", rights.companyId)
          .order("vehicle_id")
          .order("item_id")
          .range(from, to),
      ),
    ]);
    if (itemsRes.error) throw new Error(`repair form plan items: ${itemsRes.error.message}`);
    if (pointsRes.error) throw new Error(`repair form plan points: ${pointsRes.error.message}`);
    planItems = itemsRes.data ?? [];
    points = pointsRes.data ?? [];
    stock = overview.items.map((i) => ({
      id: i.id,
      name: i.name,
      partNumber: i.part_number,
      unit: i.unit,
      category: i.category,
      balance: i.balance,
      lastUnitPrice: i.lastUnitPrice,
      compatibleModels: i.compatible_models,
    }));
  }

  return (
    <RepairFormsHost
      // Смена формы или машины в адресе — свежее состояние, а не остатки прошлой.
      key={`${open}:${defaultVehicleId ?? ""}`}
      open={open}
      defaultVehicleId={defaultVehicleId}
      vehicles={formVehicles}
      planItems={planItems}
      points={points}
      stock={stock}
      orgToday={todayIn(session.organization.timezone)}
    />
  );
}
