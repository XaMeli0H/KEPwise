// Чтение регламента для экранов, которым он нужен «сбоку»: форма ремонта и
// карточка машины. Отдельный файл, чтобы не тянуть весь экран регламента.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

/** Живые пункты регламента компании. Пустой массив — регламента нет, это норма. */
export async function getServicePlanItems(companyId: string): Promise<ServicePlanItem[]> {
  const supabase = await createClient();
  const { data, error } = await readAll<ServicePlanItem>((from, to) =>
    supabase
      .from("service_plan_items")
      .select("*")
      .eq("company_id", companyId)
      .order("title")
      .range(from, to),
  );
  if (error) {
    // Пока миграция не применена в облаке — экран не должен падать.
    console.error("[service-plan] items read failed:", error.message);
    return [];
  }
  return data;
}

/** Точки отсчёта одной машины. */
export async function getVehicleServicePoints(
  companyId: string,
  vehicleId: string,
): Promise<VehicleServicePoint[]> {
  const supabase = await createClient();
  // Одна машина — столько строк, сколько пунктов в регламенте фирмы; читаем тем же способом,
  // что и остальные выборки этой таблицы (сторож unbounded-select не различает «по машине»).
  const { data, error } = await readAll<VehicleServicePoint>((from, to) =>
    supabase
      .from("vehicle_service_points")
      .select("*")
      .eq("company_id", companyId)
      .eq("vehicle_id", vehicleId)
      .order("item_id")
      .range(from, to),
  );
  if (error) {
    console.error("[service-plan] points read failed:", error.message);
    return [];
  }
  return data;
}
