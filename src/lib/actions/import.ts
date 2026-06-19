"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import type {
  VehicleCandidate,
  FuelCandidate,
  ImportSummary,
} from "@/lib/import/schema";

async function requireImportAccess(module: "fleet" | "fuel") {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) throw new Error("Unauthorized");
  if (session.membership.role !== "admin" && !hasModuleAccess(session, module)) {
    throw new Error("Forbidden");
  }
  return session;
}

const norm = (s: string) => s.toUpperCase().replace(/\s+/g, "");

export async function importVehicles(
  rows: VehicleCandidate[],
): Promise<ImportSummary> {
  const session = await requireImportAccess("fleet");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const errors: string[] = [];
  let skipped = 0;

  const { data: existing } = await supabase
    .from("vehicles")
    .select("fleet_number")
    .eq("organization_id", orgId);
  const taken = new Set((existing ?? []).map((v) => norm(v.fleet_number ?? "")));
  const seen = new Set<string>();

  const toInsert = [];
  for (const r of rows) {
    const fleet = (r.fleet_number || r.plate_number || "").trim();
    if (!fleet) {
      skipped++;
      continue;
    }
    const key = norm(fleet);
    if (taken.has(key) || seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    const odo = r.current_odometer ?? 0;
    toInsert.push({
      organization_id: orgId,
      fleet_number: fleet,
      plate_number: r.plate_number || fleet,
      vehicle_type: "van",
      vehicle_class: r.vehicle_class ?? "N1",
      make: r.make ?? "",
      model: r.model ?? "",
      year: r.year ?? null,
      vin: r.vin ?? null,
      current_odometer: odo,
      last_service_odometer: odo,
      service_interval_km: 30000,
      status: "active",
      has_scanner: false,
      has_fire_extinguisher: false,
      has_cargo_net: false,
      has_blaue_mappe: false,
    });
  }

  if (toInsert.length) {
    const { error } = await supabase.from("vehicles").insert(toInsert);
    if (error) {
      return { inserted: 0, skipped, errors: [error.message] };
    }
  }
  revalidatePath("/fleet");
  return { inserted: toInsert.length, skipped, errors };
}

export async function importFuel(rows: FuelCandidate[]): Promise<ImportSummary> {
  const session = await requireImportAccess("fuel");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const errors: string[] = [];
  let skipped = 0;

  const { data: vehicles } = await supabase
    .from("vehicles")
    .select("id, plate_number, fleet_number")
    .eq("organization_id", orgId);
  const byRef = new Map<string, string>();
  for (const v of vehicles ?? []) {
    if (v.plate_number) byRef.set(norm(v.plate_number), v.id);
    if (v.fleet_number) byRef.set(norm(v.fleet_number), v.id);
  }

  const seen = new Set<string>();
  const toInsert = [];
  for (const r of rows) {
    const ref = r.vehicle_ref ? norm(r.vehicle_ref) : "";
    const vid = ref ? byRef.get(ref) : undefined;
    if (!vid) {
      errors.push(`Vehicle not found: ${r.vehicle_ref ?? "?"}`);
      skipped++;
      continue;
    }
    if (!r.period_month || r.odometer == null || r.liters == null) {
      skipped++;
      continue;
    }
    const month = `${r.period_month.slice(0, 7)}-01`;
    const dedup = `${vid}:${month}`;
    if (seen.has(dedup)) {
      skipped++;
      continue;
    }
    seen.add(dedup);
    toInsert.push({
      organization_id: orgId,
      vehicle_id: vid,
      period_month: month,
      odometer: r.odometer,
      liters: r.liters,
      recorded_by: session.userId,
      comment: "import",
    });
  }

  if (toInsert.length) {
    // unique (vehicle_id, period_month): skip months already on record.
    const { error } = await supabase
      .from("fuel_entries")
      .upsert(toInsert, { onConflict: "vehicle_id,period_month", ignoreDuplicates: true });
    if (error) {
      return { inserted: 0, skipped, errors: [...errors, error.message] };
    }
  }
  revalidatePath("/fuel", "layout");
  return { inserted: toInsert.length, skipped, errors };
}
