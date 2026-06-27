"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin, isOwner } from "@/lib/auth/session";
import { MODULE_KEYS, type ModuleAccess } from "@/types/database";

async function requireAdmin() {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) {
    throw new Error("Forbidden");
  }
  return session;
}

export async function updateMemberAccess(memberId: string, moduleAccess: ModuleAccess) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Доступ владельца менять нельзя.
  const { data: target } = await supabase
    .from("organization_members")
    .select("is_owner, module_access")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Not found");
  if (target.is_owner) throw new Error("Cannot change owner access");

  // Право «Администрирование» выдаёт/снимает только владелец; иначе сохраняем как было.
  const next: ModuleAccess = { ...moduleAccess };
  if (!isOwner(session)) {
    const cur = (target.module_access ?? {}) as ModuleAccess;
    if (cur.admin) next.admin = cur.admin;
    else delete next.admin;
  }

  const { error } = await supabase
    .from("organization_members")
    .update({ module_access: next })
    .eq("id", memberId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);
  revalidatePath("/settings/team");
}

export { MODULE_KEYS };
