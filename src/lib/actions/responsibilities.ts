// src/lib/actions/responsibilities.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin, assertCanWrite } from "@/lib/auth/session";
import type { ResponsibilityCategory } from "@/types/database";

async function requireAdmin() {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) {
    throw new ActionError("Forbidden");
  }
  assertCanWrite(session); // read-only орг не меняет назначения ответственных
  return session;
}

export async function setResponsibility(input: {
  category: ResponsibilityCategory;
  memberId: string;
}) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase
    .from("org_responsibilities")
    .upsert(
      {
        organization_id: session.organization!.id,
        category: input.category,
        member_id: input.memberId,
      },
      { onConflict: "organization_id,category" },
    );
  if (error) throw new Error(error.message);
  revalidatePath("/settings/responsibilities");
}

export async function clearResponsibility(category: ResponsibilityCategory) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase
    .from("org_responsibilities")
    .delete()
    .eq("organization_id", session.organization!.id)
    .eq("category", category);
  if (error) throw new Error(error.message);
  revalidatePath("/settings/responsibilities");
}
