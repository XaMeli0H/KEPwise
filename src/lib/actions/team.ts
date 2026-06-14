"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import {
  MODULE_KEYS,
  ROLE_DEFAULT_MODULES,
  type MemberRole,
  type ModuleAccess,
} from "@/types/database";

async function requireAdmin() {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) {
    throw new Error("Forbidden");
  }
  return session;
}

export async function updateMemberAccess(
  memberId: string,
  moduleAccess: ModuleAccess,
) {
  const session = await requireAdmin();
  const supabase = await createClient();

  const { error } = await supabase
    .from("organization_members")
    .update({ module_access: moduleAccess })
    .eq("id", memberId)
    .eq("organization_id", session.organization!.id);

  if (error) throw new Error(error.message);
  revalidatePath("/settings/team");
}

export async function updateMemberRole(memberId: string, role: MemberRole) {
  const session = await requireAdmin();
  const supabase = await createClient();

  const { error } = await supabase
    .from("organization_members")
    .update({
      role,
      module_access: ROLE_DEFAULT_MODULES[role],
    })
    .eq("id", memberId)
    .eq("organization_id", session.organization!.id);

  if (error) throw new Error(error.message);
  revalidatePath("/settings/team");
}

export { MODULE_KEYS, ROLE_DEFAULT_MODULES };
