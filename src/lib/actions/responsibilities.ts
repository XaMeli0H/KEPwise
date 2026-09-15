// src/lib/actions/responsibilities.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule, assertCanWrite } from "@/lib/auth/session";
import { explainDbError } from "./explain-error";
import type { ResponsibilityCategory } from "@/types/database";

// Гард раздела (B2, прогон 14.09): админ ИЛИ право «Ответственные: изменять». Раньше тут
// стоял только админ, а страница уже пускала по праву — человек получал отказ
// сразу после выдачи. `canEditModule` включает админа и гейт подписки; когда
// дело в подписке, причину называем ею.
async function requireAdmin() {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  if (!canEditModule(session, "responsibilities")) {
    assertCanWrite(session); // read-only орг не меняет назначения ответственных
    throw new ActionError("Forbidden");
  }
  return session;
}

export async function setResponsibility(input: {
  category: ResponsibilityCategory;
  memberId: string;
}) {
  const session = await requireAdmin();
  const supabase = await createClient();
  // Ответственный — участник ЭТОЙ организации: id чужого человека ложился в
  // строку, и задачи уходили тому, кто их не увидит (ревью безопасности 15.09).
  const { data: member } = await supabase
    .from("organization_members")
    .select("id")
    .eq("id", input.memberId)
    .eq("organization_id", session.organization!.id)
    .maybeSingle();
  if (!member) throw new ActionError("notFound");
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
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/settings/responsibilities");
}

export async function clearResponsibility(category: ResponsibilityCategory) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase
    .from("org_responsibilities")
    .delete()
    .eq("organization_id", session.organization!.id)
    .eq("category", category)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/settings/responsibilities");
}
