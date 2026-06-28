"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, isOwner } from "@/lib/auth/session";
import { type ModuleAccess } from "@/types/database";

// Базовый URL приложения (для ссылок в письмах-приглашениях).
export async function siteOrigin(): Promise<string> {
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "https";
  const host = h.get("host") ?? "kepwise.vercel.app";
  return `${proto}://${host}`;
}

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
// Пригласить сотрудника по email: создаём пользователя без пароля + шлём письмо-приглашение
// (человек сам задаёт пароль по ссылке). Нужен настроенный SMTP в Supabase.
export async function inviteAccount(input: {
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; link?: string }> {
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

  // generateLink создаёт пользователя и ВОЗВРАЩАЕТ ссылку, НЕ отправляя письмо
  // (без лимитов встроенной почты). Ссылку показываем админу — он отдаёт сотруднику.
  const origin = await siteOrigin();
  const { data, error } = await admin.auth.admin.generateLink({
    type: "invite",
    email: input.email.trim(),
    options: { data: { full_name: input.fullName.trim() }, redirectTo: `${origin}/auth/callback` },
  });
  if (error || !data?.user) {
    const msg = error?.message ?? "";
    if (/registered|already|exists/i.test(msg)) return { ok: false, error: "emailExists" };
    return { ok: false, error: msg || "error" };
  }

  await admin.from("profiles").upsert({ id: data.user.id, full_name: input.fullName.trim() });
  const { error: mErr } = await admin.from("organization_members").insert({
    organization_id: orgId,
    user_id: data.user.id,
    is_owner: false,
    module_access: access,
    is_active: true,
  });
  if (mErr) return { ok: false, error: mErr.message };
  revalidatePath("/settings/team");
  return { ok: true, link: data.properties?.action_link };
}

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

// Найти user_id члена (с защитой владельца). Возвращает userId или ошибку.
async function resolveMemberUser(
  memberId: string,
): Promise<{ userId?: string; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: target } = await supabase
    .from("organization_members")
    .select("user_id, is_owner")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) return { error: "notFound" };
  if (target.is_owner && !isOwner(session) && !session.isPlatformAdmin) return { error: "forbidden" };
  return { userId: target.user_id as string };
}

// Задать новый пароль аккаунту (старый посмотреть нельзя — только сменить).
export async function resetMemberPassword(
  memberId: string,
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  if (password.trim().length < 6) return { ok: false, error: "passwordTooShort" };
  const { userId, error } = await resolveMemberUser(memberId);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error: uErr } = await admin.auth.admin.updateUserById(userId, { password });
  if (uErr) return { ok: false, error: uErr.message };
  return { ok: true };
}

// Сменить email (логин) аккаунта — мгновенно, без подтверждения (admin API).
export async function changeMemberEmail(
  memberId: string,
  email: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!email.trim()) return { ok: false, error: "error" };
  const { userId, error } = await resolveMemberUser(memberId);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error: uErr } = await admin.auth.admin.updateUserById(userId, {
    email: email.trim(),
    email_confirm: true,
  });
  if (uErr) {
    if (/registered|already|exists/i.test(uErr.message)) return { ok: false, error: "emailExists" };
    return { ok: false, error: uErr.message };
  }
  revalidatePath("/settings/team");
  return { ok: true };
}

// Удалить аккаунт с чисткой в БД: убираем членство в этой орг; если у пользователя нет
// других организаций — удаляем сам auth-аккаунт (каскадом чистятся profile/права). Владельца
// и себя удалить нельзя.
export async function deleteMember(memberId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const { userId, error } = await resolveMemberUser(memberId);
  if (!userId) return { ok: false, error };
  if (userId === session.userId) return { ok: false, error: "error" };

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  await admin.from("organization_members").delete().eq("id", memberId).eq("organization_id", orgId);
  const { data: others } = await admin
    .from("organization_members")
    .select("id")
    .eq("user_id", userId)
    .limit(1);
  if (!others || others.length === 0) {
    await admin.auth.admin.deleteUser(userId);
  }
  revalidatePath("/settings/team");
  return { ok: true };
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
