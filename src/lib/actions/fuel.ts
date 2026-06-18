// src/lib/actions/fuel.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";

async function requireFuelAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  if (!hasModuleAccess(session, "fuel") && session.membership.role !== "admin") {
    throw new Error("Forbidden");
  }
  return session;
}

// Accepts "YYYY-MM" or any ISO date; normalizes to the first of that month.
function firstOfMonth(period: string): string {
  return `${period.slice(0, 7)}-01`;
}

export type FuelEntryInput = {
  vehicleId: string;
  periodMonth: string;
  odometer: number;
  liters: number;
  comment?: string;
};

export async function addFuelEntry(input: FuelEntryInput) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("fuel_entries").insert({
    organization_id: session.organization!.id,
    vehicle_id: input.vehicleId,
    period_month: firstOfMonth(input.periodMonth),
    odometer: input.odometer,
    liters: input.liters,
    recorded_by: session.userId,
    comment: input.comment ?? "",
  });
  if (error) throw new Error(error.message);
  revalidatePath("/fuel", "layout");
}

export async function updateFuelEntry(input: {
  id: string;
  odometer: number;
  liters: number;
  comment?: string;
}) {
  await requireFuelAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("fuel_entries")
    .update({
      odometer: input.odometer,
      liters: input.liters,
      comment: input.comment ?? "",
    })
    .eq("id", input.id);
  if (error) throw new Error(error.message);
  revalidatePath("/fuel", "layout");
}

export async function deleteFuelEntry(id: string) {
  await requireFuelAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("fuel_entries").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/fuel", "layout");
}
