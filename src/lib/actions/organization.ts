"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin } from "@/lib/auth/session";

// Периодичность обходов (месяцы) — только админ-область.
export async function setInspectionInterval(months: number) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new Error("Forbidden");
  const value = Math.max(1, Math.round(months));

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ inspection_interval_months: value })
    .eq("id", session.organization.id);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
  revalidatePath("/reminders");
  revalidatePath("/inspection");
}
