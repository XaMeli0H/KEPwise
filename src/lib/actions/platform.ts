"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteOrigin } from "@/lib/actions/team";
import { getSessionContext } from "@/lib/auth/session";

async function requirePlatform() {
  const session = await getSessionContext();
  if (!session?.isPlatformAdmin) throw new Error("Forbidden");
  return session;
}

// Войти как организация (платформенный админ). Ставит куку + пишет аудит.
export async function setActiveOrg(orgId: string) {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { data: org } = await supabase.from("organizations").select("id").eq("id", orgId).maybeSingle();
  if (!org) throw new Error("Not found");

  const store = await cookies();
  store.set("kepwise-active-org", orgId, { httpOnly: true, sameSite: "lax", path: "/" });
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "enter_org",
  });
  revalidatePath("/", "layout");
}

export async function clearActiveOrg() {
  await requirePlatform();
  const store = await cookies();
  store.delete("kepwise-active-org");
  revalidatePath("/", "layout");
}

export async function createOrganization(input: {
  name: string;
  vehicleLimit: number;
  ownerEmail?: string;
}): Promise<{ ok: boolean; error?: string; link?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .insert({ name: input.name.trim(), vehicle_limit: Math.max(1, Math.round(input.vehicleLimit)) })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };

  // Владелец компании по email — генерируем ссылку-приглашение (без отправки письма).
  let inviteError: string | undefined;
  let link: string | undefined;
  if (input.ownerEmail?.trim()) {
    try {
      const admin = createAdminClient();
      const origin = await siteOrigin();
      const { data: invited, error: iErr } = await admin.auth.admin.generateLink({
        type: "invite",
        email: input.ownerEmail.trim(),
        options: { redirectTo: `${origin}/auth/callback` },
      });
      if (iErr || !invited?.user) {
        inviteError = /registered|already|exists/i.test(iErr?.message ?? "")
          ? "emailExists"
          : iErr?.message ?? "error";
      } else {
        link = invited.properties?.action_link;
        await admin.from("organization_members").insert({
          organization_id: data.id,
          user_id: invited.user.id,
          is_owner: true,
          module_access: {},
          is_active: true,
        });
      }
    } catch {
      inviteError = "serviceKeyMissing";
    }
  }

  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: data.id,
    action: "create_org",
  });
  revalidatePath("/platform");
  // Компания создана; ссылку владельца возвращаем для показа (если инвайт не удался — error).
  return { ok: true, error: inviteError, link };
}

export async function setOrgLimit(orgId: string, limit: number) {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ vehicle_limit: Math.max(1, Math.round(limit)) })
    .eq("id", orgId);
  if (error) throw new Error(error.message);
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "set_limit",
  });
  revalidatePath("/platform");
}
