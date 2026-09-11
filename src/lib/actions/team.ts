"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, isOwner, assertCanWrite } from "@/lib/auth/session";
import { authErrorKey } from "@/lib/auth/auth-errors";
import { probeEmailRegistered } from "@/lib/auth/admin-users";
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
    throw new ActionError("Forbidden");
  }
  // 2FA обязательна для управления командой: если аутентификатор зарегистрирован,
  // но код в этой сессии не введён (aal1) — действие отклоняем (защита от прямого
  // вызова в обход UI-гейта страницы). Платформенному админу исключения нет:
  // «свой гейт» у него только на /platform, а сюда он входит той же сессией —
  // без фактора аккаунт заводился из карточки мимо 2FA (прогон 11.09).
  {
    const supabase = await createClient();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") {
      throw new ActionError("Forbidden");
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

// Пригласить в организацию: GoTrue сам создаёт пользователя БЕЗ пароля и шлёт
// письмо со ссылкой на /auth/callback, где человек задаёт пароль сам. Пароля не
// видит никто, включая админа. inviteUserByEmail — admin-эндпоинт, капча к нему
// не применяется (в отличие от публичного /recover).
// Право «Администрирование» в наборе доступа может выдать только владелец.
// `invited` отвечает ровно на «письмо ушло?» и не зависит от `ok`/`userId`: после
// успешного inviteUserByEmail упасть может ещё вставка членства, и тогда молчать
// нельзя — иначе админ решит, что приглашения не было, и заведёт второй аккаунт.
//
// Внутреннее ядро: отдаёт userId, наружу его не показываем (см. inviteAccount).
async function inviteToOrg(
  orgId: string,
  input: { fullName: string; email: string; moduleAccess: ModuleAccess },
  allowAdminGrant: boolean,
): Promise<{ ok: boolean; error?: string; invited?: boolean; userId?: string }> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }

  const access: ModuleAccess = { ...input.moduleAccess };
  if (!allowAdminGrant) delete access.admin;

  const email = input.email.trim();
  const fullName = input.fullName.trim();

  // Занятость адреса проверяем ДО письма: inviteUserByEmail не ошибается на
  // адресе с непринятым приглашением — он повторно шлёт письмо и возвращает
  // уже существующего (возможно, ЧУЖОГО) пользователя. Без этой проверки мы бы
  // перезаписали его профиль сервисным клиентом и втащили его в свою орг.
  // "unknown" трактуем как отказ: без подтверждения «адрес свободен» писать
  // сервисным клиентом нельзя (проверка ходит в тот же Supabase, что и invite).
  const probe = await probeEmailRegistered(email);
  if (probe === "exists") return { ok: false, error: "emailExists" };
  if (probe === "unknown") return { ok: false, error: "error" };

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback`,
    data: { full_name: fullName },
  });
  // Письмо не ушло — пользователь не создан. «Аккаунт есть, войти некому» не бывает.
  if (error || !data?.user) return { ok: false, error: authErrorKey(error?.message) };

  // Страховка от гонки (два админа зовут один адрес одновременно): у только что
  // созданного пользователя членств нет вообще. Есть — значит вернулся чужой,
  // и трогать его профиль/членства мы не имеем права.
  const { data: existing, error: raceErr } = await admin
    .from("organization_members")
    .select("id")
    .eq("user_id", data.user.id)
    .limit(1);
  // Fail-closed: выборка не удалась — трактуем как «гонка не исключена», не
  // как «гонки нет», иначе рискуем перезаписать профиль/членства чужого юзера.
  if (raceErr) {
    console.error("[team/inviteToOrg] race check failed:", raceErr.message);
    return { ok: false, error: "error" };
  }
  // Раз inviteUserByEmail дошёл сюда без ошибки, а у вернувшегося юзера уже
  // есть чужое членство — это не наш свежесозданный аккаунт, а чужой
  // непринятый (confirmed_at is null, см. admin-users.ts): GoTrue в этом
  // случае молча шлёт письмо ПОВТОРНО. invited:true — письмо реально ушло.
  if (existing?.length) return { ok: false, invited: true, error: "emailExists" };

  await admin.from("profiles").upsert({ id: data.user.id, full_name: fullName });
  const { error: mErr } = await admin.from("organization_members").insert({
    organization_id: orgId,
    user_id: data.user.id,
    is_owner: false,
    module_access: access,
    is_active: true,
  });
  // Сырой текст Postgres пользователю не показываем — generic-ключ + лог.
  if (mErr) {
    console.error("[team/inviteToOrg] membership insert failed:", mErr.message);
    return { ok: false, invited: true, error: "error" };
  }
  revalidatePath("/settings/team");
  return { ok: true, invited: true, userId: data.user.id };
}

export async function inviteAccount(input: {
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; invited?: boolean }> {
  const session = await requireAdmin();
  // userId — внутренняя деталь, клиенту его не сериализуем.
  const { ok, error, invited } = await inviteToOrg(
    session.organization!.id,
    input,
    isOwner(session) || Boolean(session.isPlatformAdmin),
  );
  return { ok, error, invited };
}

// Создать аккаунт для сотрудника и связать: ядро inviteAccount + employees.user_id.
export async function grantEmployeeAccess(input: {
  employeeId: string;
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; invited?: boolean }> {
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

  const res = await inviteToOrg(
    orgId,
    { fullName: input.fullName, email: input.email, moduleAccess: input.moduleAccess },
    isOwner(session) || Boolean(session.isPlatformAdmin),
  );
  // Признак отправки письма прокидываем как есть: он живёт отдельно от ok/userId
  // (см. inviteToOrg). userId наружу не отдаём — он нужен только здесь.
  if (!res.ok || !res.userId) return { ok: false, invited: res.invited, error: res.error };

  const { data: linked, error: linkErr } = await supabase
    .from("employees")
    .update({ user_id: res.userId })
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .is("user_id", null)
    .select("id");
  // Приглашение уже ушло — invited:true, чтобы UI не соврал «ничего не произошло».
  if (linkErr) {
    if (linkErr.code !== "23505") {
      console.error("[team/grantEmployeeAccess] link failed:", linkErr.message);
    }
    return {
      ok: false,
      invited: true,
      error: linkErr.code === "23505" ? "alreadyLinked" : "error",
    };
  }
  // Гонка: сотрудника успели связать параллельно — не перезаписываем чужую связь.
  if (!linked?.length) return { ok: false, invited: true, error: "alreadyLinked" };
  revalidatePath(`/employees/${input.employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true, invited: true };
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
    if (error.code !== "23505") console.error("[team/linkEmployeeAccount]", error.message);
    return { ok: false, error: error.code === "23505" ? "alreadyLinked" : "error" };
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
  if (error) {
    console.error("[team/unlinkEmployeeAccess]", error.message);
    return { ok: false, error: "error" };
  }
  revalidatePath(`/employees/${employeeId}`);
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

// Повторно отправить приглашение: письмо потерялось/попало в спам. Работает
// ТОЛЬКО пока приглашение не принято — GoTrue шлёт его заново; принявшему он
// ответит email_exists. Пароль уже вошедшего сотрудника админ сменить не может
// вообще: публичный /recover требует капчу, а её токен добывается только в
// браузере самого человека («Забыли пароль?» на входе).
export async function resendMemberInvite(
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { userId, error } = await resolveMemberUser(memberId);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: found, error: gErr } = await admin.auth.admin.getUserById(userId);
  const email = found?.user?.email;
  if (gErr || !email) return { ok: false, error: "notFound" };

  const { error: iErr } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback`,
  });
  if (iErr) return { ok: false, error: authErrorKey(iErr.message) };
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
  // Сырой текст GoTrue пользователю не показываем — сопоставляем через общий
  // маппер (см. auth-errors.ts), иначе UI замаскирует его в generic "Ошибка".
  if (uErr) return { ok: false, error: authErrorKey(uErr.message) };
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
