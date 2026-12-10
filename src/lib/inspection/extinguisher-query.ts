// src/lib/inspection/extinguisher-query.ts
// Состояние машины по журналу обходов: срок огнетушителя (211, правило — в
// ./extinguisher) и нехватка обязательных вещей по последнему обходу (10.12,
// `@/lib/fleet/attention`). Плюс срок TÜV из документов машины.
// Читается под правами зрителя: обходы видят «Осмотр» и «Автопарк»; мастер цеха
// без них получает пустоту — и метки нет, а не ложное «срока нет».
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { currentVehicleDocs } from "@/lib/fleet/current-docs";
import { missingByVehicle, type MissingState, type RoundRow } from "@/lib/fleet/attention";
import { currentFxDue, currentFxDueByVehicle, type FxRound } from "./extinguisher";

const ROUND_COLUMNS = "id, vehicle_id, equipment, fire_extinguisher_due, origin";

export type RoundState = { fx: Map<string, string>; missing: Map<string, MissingState> };

/** Срок огнетушителя и нехватка вещей одной машины. */
export async function getVehicleRoundState(
  orgId: string,
  vehicleId: string,
): Promise<{ fxDue: string | null; missing: MissingState | null }> {
  const supabase = await createClient();
  const rows = await readAll((from, to) =>
    supabase
      .from("vehicle_inspections")
      .select(ROUND_COLUMNS)
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .order("inspected_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (rows.error) throw new Error(rows.error.message);
  const data = rows.data as (FxRound & RoundRow)[];
  return { fxDue: currentFxDue(data), missing: missingByVehicle(data).get(vehicleId) ?? null };
}

/**
 * Сроки огнетушителей и нехватка вещей всех машин переданных депо.
 * Обычно одно депо (`[активная]`); в «Все локации» — `scopeOrgIds` (07.10).
 */
export async function getRoundStateByVehicle(orgIds: string[]): Promise<RoundState> {
  const supabase = await createClient();
  const rows = await readAll((from, to) =>
    supabase
      .from("vehicle_inspections")
      .select(ROUND_COLUMNS)
      .in("organization_id", orgIds)
      .is("voided_at", null)
      .order("inspected_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (rows.error) throw new Error(rows.error.message);
  const data = rows.data as (FxRound & RoundRow)[];
  return { fx: currentFxDueByVehicle(data), missing: missingByVehicle(data) };
}

/** Сроки огнетушителей: vehicle_id → конец месяца. */
export async function getFxDuesByVehicle(orgIds: string[]): Promise<Map<string, string>> {
  return (await getRoundStateByVehicle(orgIds)).fx;
}

/**
 * Действующий срок TÜV/HU машин (документ `tuv_hu`, `currentVehicleDocs`:
 * продление вытесняет старый срок). vehicle_id → дата.
 */
export async function getHuDuesByVehicle(orgIds: string[]): Promise<Map<string, string>> {
  const supabase = await createClient();
  const rows = await readAll((from, to) =>
    supabase
      .from("vehicle_documents")
      .select("id, vehicle_id, doc_type, expires_on")
      .in("organization_id", orgIds)
      .eq("doc_type", "tuv_hu")
      .not("expires_on", "is", null)
      .order("id")
      .range(from, to),
  );
  if (rows.error) throw new Error(rows.error.message);
  return huDueMap(rows.data as { vehicle_id: string | null; doc_type: string; expires_on: string | null }[]);
}

/** Чистая часть: из строк документов — действующий срок TÜV каждой машины. */
export function huDueMap(docs: readonly { vehicle_id: string | null; doc_type: string; expires_on: string | null }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of currentVehicleDocs(docs.filter((x) => x.doc_type === "tuv_hu"))) {
    if (d.vehicle_id) out.set(d.vehicle_id, d.expires_on);
  }
  return out;
}
