"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, isOwner, assertCanWrite } from "@/lib/auth/session";
import { generatePassword } from "@/lib/auth/password";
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
  // 2FA обязательна для управления командой: если аутентификатор зарегистрирован,
  // но код в этой сессии не введён (aal1) — действие отклоняем (защита от прямого
  // вызова в обход UI-гейта страницы). Платформенный админ проходит свой гейт.
  if (!session.isPlatformAdmin) {
    const supabase = await createClient();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") {
      throw new Error("Forbidden");
    }
  }
  // Гейт биллинга: в read-only орг управление аккаунтами/правами закрыто (запись).
  assertCanWrite(session);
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

// Создать аккаунт с готовым логином и СЛУЧАЙНЫМ паролем: человек заходит сразу (email+пароль),
// без ссылок/установки пароля. Логин+пароль возвращаем — админ передаёт сотруднику.
// Только админ-область; право «Администрирование» в наборе доступа может выдать только владелец.
export async function inviteAccount(input: {
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; email?: string; password?: string; userId?: string }> {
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

  const email = input.email.trim();
  const password = generatePassword();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: input.fullName.trim() },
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
  return { ok: true, email, password, userId: data.user.id };
}

// Создать аккаунт для сотрудника и связать: ядро inviteAccount + employees.user_id.
export async function grantEmployeeAccess(input: {
  employeeId: string;
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; email?: string; password?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: emp } = await supabase
    .from("employees")
    .select("id, user_id")
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!emp) return { ok: false, error: "notFound" };
  if (emp.user_id) return { ok: false, error: "alreadyLinked" };

  const res = await inviteAccount({
    fullName: input.fullName,
    email: input.email,
    moduleAccess: input.moduleAccess,
  });
  // userId — внутренняя деталь, клиенту его не сериализуем.
  const { userId, ...pub } = res;
  if (!res.ok || !userId) return pub;

  const { data: linked, error: linkErr } = await supabase
    .from("employees")
    .update({ user_id: userId })
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .is("user_id", null)
    .select("id");
  if (linkErr) {
    // Аккаунт создан, но связь не встала — вернём креды с ошибкой связи, не маскируя.
    return { ...pub, ok: false, error: linkErr.code === "23505" ? "alreadyLinked" : linkErr.message };
  }
  // Гонка: сотрудника успели связать параллельно — не перезаписываем чужую связь.
  if (!linked?.length) return { ...pub, ok: false, error: "alreadyLinked" };
  revalidatePath(`/employees/${input.employeeId}`);
  revalidatePath("/settings/team");
  return pub;
}

// Привязать существующий аккаунт к сотруднику.
export async function linkEmployeeAccount(
  employeeId: string,
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: emp } = await supabase
    .from("employees")
    .select("id, user_id")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!emp) return { ok: false, error: "notFound" };
  if (emp.user_id) return { ok: false, error: "alreadyLinked" };

  const { data: member } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!member) return { ok: false, error: "notFound" };

  const { data: updated, error } = await supabase
    .from("employees")
    .update({ user_id: member.user_id })
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .is("user_id", null)
    .select("id");
  if (error) {
    // 23505 — аккаунт уже привязан к другому сотруднику (уникальный индекс).
    return { ok: false, error: error.code === "23505" ? "alreadyLinked" : error.message };
  }
  if (!updated?.length) return { ok: false, error: "alreadyLinked" }; // сотрудник уже связан
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true };
}

// Отвязать аккаунт от сотрудника (аккаунт остаётся жить).
export async function unlinkEmployeeAccess(
  employeeId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { error } = await supabase
    .from("employees")
    .update({ user_id: null })
    .eq("id", employeeId)
    .eq("organization_id", orgId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true };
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

// Сбросить 2FA сотрудника (потерял телефон): admin API удаляет его факторы,
// при следующем заходе в «Команда и права» он настроит аутентификатор заново.
export async function resetMemberTwoFa(memberId: string): Promise<{ ok: boolean; error?: string }> {
  const { userId, error } = await resolveMemberUser(memberId);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data, error: lErr } = await admin.auth.admin.mfa.listFactors({ userId });
  if (lErr) return { ok: false, error: lErr.message };
  for (const f of data?.factors ?? []) {
    const { error: dErr } = await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (dErr) return { ok: false, error: dErr.message };
  }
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
  // Рвём связь с кадровой записью этой организации (auth-юзер может жить в другой орг).
  await admin
    .from("employees")
    .update({ user_id: null })
    .eq("organization_id", orgId)
    .eq("user_id", userId);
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
