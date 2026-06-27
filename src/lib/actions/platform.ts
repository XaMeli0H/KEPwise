"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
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

export async function createOrganization(input: { name: string; vehicleLimit: number }) {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .insert({ name: input.name.trim(), vehicle_limit: Math.max(1, Math.round(input.vehicleLimit)) })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: data.id,
    action: "create_org",
  });
  revalidatePath("/platform");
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
