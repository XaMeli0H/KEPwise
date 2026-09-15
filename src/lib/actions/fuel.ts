// src/lib/actions/fuel.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { trackAction } from "@/lib/activity/track-server";

async function requireFuelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  if (!canEditModule(session, "fuel")) {
    throw new ActionError("Forbidden");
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
  await assertOwned(supabase, "vehicles", input.vehicleId, session.organization!.id, "vehicle_not_found");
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
  await trackAction(session, "addFuelEntry", "ok");
  revalidatePath("/fuel", "layout");
}

export async function updateFuelEntry(input: {
  id: string;
  odometer: number;
  liters: number;
  comment?: string;
}) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("fuel_entries")
    .update({
      odometer: input.odometer,
      liters: input.liters,
      comment: input.comment ?? "",
    })
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/fuel", "layout");
}

export async function deleteFuelEntry(id: string) {
  const session = await requireFuelAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("fuel_entries")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/fuel", "layout");
}
