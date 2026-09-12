"use server";

// Депо (127): переключение, создание, переименование.
//
// Депо — организация с родителем; доступ к нему — членство. Переключатель
// принимает только депо из `session.depots` (то есть с членством), поэтому
// cookie не может увести человека в депо, о котором он не должен знать.

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { assertCanWrite, getSessionContext, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { explainDbError } from "./explain-error";

const ACTIVE_ORG_COOKIE = "kepwise-active-org";

export async function switchDepot(orgId: string) {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  if (!session.depots.some((d) => d.id === orgId)) throw new ActionError("Forbidden");
  const store = await cookies();
  store.set(ACTIVE_ORG_COOKIE, orgId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    // Год с лишним: через 30 дней тихий возврат в первое депо путал людей.
    maxAge: 60 * 60 * 24 * 400,
  });
  revalidatePath("/", "layout");
  // Права одни на компанию, поэтому домашний раздел тот же, что и в текущем депо.
  redirect(homePath(session));
}

/** Владелец или админ компании — управляет депо и командой всей компании. */
async function requireCompanyAdmin() {
  const session = await getSessionContext();
  if (!session?.organization || !session.company || !isAdmin(session)) throw new ActionError("Forbidden");
  assertCanWrite(session);
  return session;
}

export async function createDepot(input: { name: string }): Promise<{ id: string }> {
  const session = await requireCompanyAdmin();
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ActionError("depotNameRequired");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_depot", { p_company: session.company!.id, p_name: name });
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/", "layout");
  return { id: data as string };
}

export async function renameDepot(input: { id: string; name: string }) {
  const session = await requireCompanyAdmin();
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ActionError("depotNameRequired");
  // Головная не переименовывается отсюда: её имя — имя компании в актах и
  // письмах, оно меняется в настройках компании.
  const depot = session.depots.find((d) => d.id === input.id);
  if (!depot || depot.isHead) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ name })
    .eq("id", input.id)
    .eq("parent_id", session.company!.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}
