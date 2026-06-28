"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, isOwner } from "@/lib/auth/session";
import { type ModuleAccess } from "@/types/database";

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

  // Право «Администрирование» выдаёт/снимает только владелец (или платформенный админ).
  const next: ModuleAccess = { ...moduleAccess };
  if (!isOwner(session) && !session.isPlatformAdmin) {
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

// Создать новый аккаунт для входа (логин+пароль вручную). Только админ-область;
// право «Администрирование» в наборе доступа может выдать только владелец.
// Возвращает результат (а не кидает) — чтобы реальная причина показывалась пользователю,
// а не маскировалась Next в проде. error = i18n-ключ известной ошибки или сырой текст.
export async function createAccount(input: {
  fullName: string;
  email: string;
  password: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }

  const access: ModuleAccess = { ...input.moduleAccess };
  if (!isOwner(session) && !session.isPlatformAdmin) delete access.admin;

  const { data: created, error: cErr } = await admin.auth.admin.createUser({
    email: input.email.trim(),
    password: input.password,
    email_confirm: true,
    user_metadata: { full_name: input.fullName.trim() },
  });
  if (cErr || !created?.user) {
    const msg = cErr?.message ?? "";
    if (/registered|already|exists/i.test(msg)) return { ok: false, error: "emailExists" };
    return { ok: false, error: msg || "create_failed" };
  }
  const userId = created.user.id;

  await admin.from("profiles").upsert({ id: userId, full_name: input.fullName.trim() });

  const { error: mErr } = await admin.from("organization_members").insert({
    organization_id: orgId,
    user_id: userId,
    is_owner: false,
    module_access: access,
    is_active: true,
  });
  if (mErr) return { ok: false, error: mErr.message };
  revalidatePath("/settings/team");
  return { ok: true };
}

// Задать новый пароль аккаунту (старый посмотреть нельзя — только сменить).
export async function resetMemberPassword(memberId: string, password: string) {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  if (password.trim().length < 6) throw new Error("password_too_short");

  const supabase = await createClient();
  const { data: target } = await supabase
    .from("organization_members")
    .select("user_id, is_owner")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Not found");
  if (target.is_owner && !isOwner(session) && !session.isPlatformAdmin) throw new Error("Forbidden");

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(target.user_id, { password });
  if (error) throw new Error(error.message);
}

// Деактивировать/вернуть аккаунт (владельца — нельзя).
export async function setMemberActive(memberId: string, active: boolean) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: target } = await supabase
    .from("organization_members")
    .select("is_owner")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Not found");
  if (target.is_owner) throw new Error("Cannot deactivate owner");

  const { error } = await supabase
    .from("organization_members")
    .update({ is_active: active })
    .eq("id", memberId)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  revalidatePath("/settings/team");
}
