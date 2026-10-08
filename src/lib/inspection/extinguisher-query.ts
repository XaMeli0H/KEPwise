// src/lib/inspection/extinguisher-query.ts
// Текущий срок огнетушителя из журнала обходов (211). Правило — в ./extinguisher.
// Читается под правами зрителя: обходы видят «Осмотр» и «Автопарк»; мастер цеха
// без них получает пустоту — и метки нет, а не ложное «срока нет».
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { currentFxDue, currentFxDueByVehicle, type FxRound } from "./extinguisher";

const FX_COLUMNS = "vehicle_id, equipment, fire_extinguisher_due";

/** Срок огнетушителя одной машины; null — нет срока (или нет права читать обходы). */
export async function getVehicleFxDue(orgId: string, vehicleId: string): Promise<string | null> {
  const supabase = await createClient();
  const rows = await readAll((from, to) =>
    supabase
      .from("vehicle_inspections")
      .select(FX_COLUMNS)
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .order("inspected_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (rows.error) throw new Error(rows.error.message);
  return currentFxDue(rows.data as FxRound[]);
}

/**
 * Сроки огнетушителей всех машин переданных депо: vehicle_id → конец месяца.
 * Обычно одно депо (`[активная]`); в «Все локации» — `scopeOrgIds` (07.10).
 */
export async function getFxDuesByVehicle(orgIds: string[]): Promise<Map<string, string>> {
  const supabase = await createClient();
  const rows = await readAll((from, to) =>
    supabase
      .from("vehicle_inspections")
      .select(FX_COLUMNS)
      .in("organization_id", orgIds)
      .is("voided_at", null)
      .order("inspected_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (rows.error) throw new Error(rows.error.message);
  return currentFxDueByVehicle(rows.data as FxRound[]);
}
