"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generatePassword } from "@/lib/auth/password";
import { sendEmail } from "@/lib/email/send";
import { getSessionContext } from "@/lib/auth/session";
import {
  SECRET_NAMES,
  invalidateSecretCache,
  invalidateOrgSecretCache,
} from "@/lib/platform/secrets";
import { isAllowedAiModel } from "@/lib/assistant/model";
import { generateWeeklyReport } from "@/lib/platform/weekly-report";
import {
  AI_FEATURES,
  invalidateFeatureModelCache,
  type AiFeature,
} from "@/lib/ai/feature-models";

async function requirePlatform() {
  const session = await getSessionContext();
  if (!session?.isPlatformAdmin) throw new Error("Forbidden");
  // 2FA: если у админа зарегистрирован аутентификатор, платформенные действия
  // требуют завершённого челленджа (aal2) в текущей сессии.
  const supabase = await createClient();
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    throw new Error("Forbidden");
  }
  return session;
}

// Кука активной организации платформенного админа (30 дней: после входа
// админ попадает туда, где был).
async function setActiveOrgCookie(orgId: string): Promise<void> {
  const store = await cookies();
  store.set("kepwise-active-org", orgId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

// Войти как организация (платформенный админ). Ставит куку + пишет аудит.
export async function setActiveOrg(
  orgId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();
  // Своя организация (есть активное членство) — просто переключение, без машинерии
  // поддержки: согласие/причина/журнал/письмо относятся к доступу в ЧУЖИЕ данные.
  const { data: ownMembership } = await supabase
    .from("organization_members")
    .select("id")
    .eq("organization_id", orgId)
    .eq("user_id", session.userId)
    .eq("is_active", true)
    .maybeSingle();
  if (ownMembership) {
    await setActiveOrgCookie(orgId);
    revalidatePath("/", "layout");
    return { ok: true };
  }
  // DSGVO: доступ провайдера к данным клиента — только с указанной причиной (под журнал).
  const why = reason?.trim();
  if (!why) return { ok: false, error: "accessReasonPrompt" };
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, support_access_enabled")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  // Доступ по согласию: клиент может отключить поддержку провайдера.
  if (!org.support_access_enabled) return { ok: false, error: "supportDisabledMsg" };

  await setActiveOrgCookie(orgId);
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "enter_org",
    reason: why,
  });
  // Уведомить владельца компании о заходе (best-effort; работает при настроенном Resend).
  notifyOwnerOfAccess(orgId, org.name as string, why).catch(() => {});
  revalidatePath("/", "layout");
  return { ok: true };
}

// Письмо владельцу компании при заходе провайдера в его данные (прозрачность).
async function notifyOwnerOfAccess(orgId: string, orgName: string, reason: string): Promise<void> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return;
  }
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return;
  const { data: u } = await admin.auth.admin.getUserById(owner.user_id as string);
  const email = u?.user?.email;
  if (!email) return;
  await sendEmail(
    email,
    `KEPwise: Support-Zugriff auf „${orgName}"`,
    `<p>Ein KEPwise-Administrator hat auf die Daten Ihrer Firma <b>${orgName}</b> zugegriffen.</p>` +
      `<p><b>Grund:</b> ${reason}</p>` +
      `<p>Alle Zugriffe sehen Sie jederzeit in den Einstellungen unter „Zugriff des Anbieters auf Ihre Daten".</p>`,
  );
}

// Запрос на наблюдение: согласие клиента выключено — вместо отказа оператор
// отправляет запрос, владелец/админ клиента одобряет его баннером в приложении.
export async function requestSupportAccess(
  orgId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string; alreadyEnabled?: boolean }> {
  const session = await requirePlatform();
  const why = reason?.trim();
  if (!why) return { ok: false, error: "accessReasonPrompt" };
  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, support_access_enabled")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  // Клиент уже дал согласие (гонка с тумблером) — запрос не нужен, можно входить.
  if (org.support_access_enabled) return { ok: true, alreadyEnabled: true };

  const { error } = await supabase.from("platform_access_requests").insert({
    organization_id: orgId,
    requested_by: session.userId,
    reason: why,
  });
  // 23505 (partial unique «один pending на орг») — запрос уже висит: идемпотентный успех.
  if (error && error.code !== "23505") return { ok: false, error: error.message };
  if (!error) {
    await supabase.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: orgId,
      action: "request_access",
      reason: why,
    });
    // Письмо владельцу — best-effort: баннер он увидит только открыв приложение.
    notifySupportRequest(orgId, org.name as string, why).catch(() => {});
  }
  revalidatePath("/platform");
  return { ok: true };
}

// Письмо владельцу о запросе поддержки на доступ (прозрачность, DSGVO).
async function notifySupportRequest(orgId: string, orgName: string, reason: string): Promise<void> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return;
  }
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return;
  const { data: u } = await admin.auth.admin.getUserById(owner.user_id as string);
  const email = u?.user?.email;
  if (!email) return;
  await sendEmail(
    email,
    `KEPwise: Support-Zugriffsanfrage für „${orgName}"`,
    `<p>Der KEPwise-Support bittet um Zugriff auf die Daten Ihrer Firma <b>${orgName}</b>, um Ihnen zu helfen.</p>` +
      `<p><b>Grund:</b> ${reason}</p>` +
      `<p>Öffnen Sie die App: dort können Sie die Anfrage genehmigen oder ablehnen. ` +
      `Den Zugriff können Sie jederzeit in den Einstellungen wieder deaktivieren.</p>`,
  );
}

// Включить режим поддержки в чужой организации: причина обязательна.
// TTL 60 минут ставит БД (default + check в миграции 060) — expires_at не передаём.
export async function startSupportSession(
  orgId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const why = reason?.trim();
  if (!why) return { ok: false, error: "accessReasonPrompt" };
  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organizations")
    .select("id, support_access_enabled")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  if (!org.support_access_enabled) return { ok: false, error: "supportDisabledMsg" };

  const { error } = await supabase.from("platform_support_sessions").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    reason: why,
  });
  if (error) return { ok: false, error: error.message };
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "support_start",
    reason: why,
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

// Завершить режим поддержки досрочно.
export async function endSupportSession(orgId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { data: ended, error } = await supabase
    .from("platform_support_sessions")
    .update({ ended_at: new Date().toISOString() })
    .eq("admin_user_id", session.userId)
    .eq("organization_id", orgId)
    .is("ended_at", null)
    .select("id");
  if (error) return { ok: false, error: error.message };
  // Нечего завершать (двойной клик / TTL истёк) — не пишем ложный support_end в журнал.
  if (!ended?.length) {
    revalidatePath("/", "layout");
    return { ok: true };
  }
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "support_end",
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function clearActiveOrg() {
  await requirePlatform();
  const store = await cookies();
  store.delete("kepwise-active-org");
  revalidatePath("/", "layout");
  redirect("/platform"); // выход из компании → кабинет провайдера (один переход)
}

export async function createOrganization(input: {
  name: string;
  vehicleLimit: number;
  ownerEmail?: string;
  carrier?: string;
}): Promise<{ ok: boolean; error?: string; email?: string; password?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();

  // Владельца создаём ПЕРВЫМ: если email занят/ошибка — компанию не создаём (нет «сирот»).
  let ownerUserId: string | undefined;
  let email: string | undefined;
  let password: string | undefined;
  if (input.ownerEmail?.trim()) {
    let admin;
    try {
      admin = createAdminClient();
    } catch {
      return { ok: false, error: "serviceKeyMissing" };
    }
    const ownerEmail = input.ownerEmail.trim();
    const pw = generatePassword();
    const { data: created, error: iErr } = await admin.auth.admin.createUser({
      email: ownerEmail,
      password: pw,
      email_confirm: true,
    });
    if (iErr || !created?.user) {
      return {
        ok: false,
        error: /registered|already|exists/i.test(iErr?.message ?? "")
          ? "emailExists"
          : iErr?.message ?? "error",
      };
    }
    ownerUserId = created.user.id;
    email = ownerEmail;
    password = pw;
  }

  const { data, error } = await supabase
    .from("organizations")
    .insert({
      name: input.name.trim(),
      vehicle_limit: Math.max(1, Math.round(input.vehicleLimit)),
      carrier: input.carrier?.trim().slice(0, 40) || "GLS",
    })
    .select("id")
    .single();
  if (error) {
    // Откат: компания не создалась — убираем уже созданного владельца, чтобы не было «сирот».
    if (ownerUserId) {
      try {
        createAdminClient().auth.admin.deleteUser(ownerUserId);
      } catch {}
    }
    return { ok: false, error: error.message };
  }

  if (ownerUserId) {
    const admin = createAdminClient();
    await admin.from("organization_members").insert({
      organization_id: data.id,
      user_id: ownerUserId,
      is_owner: true,
      module_access: {},
      is_active: true,
    });
  }

  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: data.id,
    action: "create_org",
  });
  revalidatePath("/platform");
  return { ok: true, email, password };
}

// Удалить компанию целиком: каскадом чистятся все её данные и членства; auth-аккаунты её
// участников удаляем, если они больше нигде не состоят. Только платформенный админ.
export async function deleteOrganization(orgId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }

  // Соберём участников до удаления, чтобы потом подчистить их auth-аккаунты.
  const { data: members } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId);
  const userIds = [...new Set((members ?? []).map((m) => m.user_id as string))];

  const { error } = await admin.from("organizations").delete().eq("id", orgId);
  if (error) return { ok: false, error: error.message };

  for (const uid of userIds) {
    const { data: others } = await admin
      .from("organization_members")
      .select("id")
      .eq("user_id", uid)
      .limit(1);
    if (!others || others.length === 0) {
      await admin.auth.admin.deleteUser(uid);
    }
  }

  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "delete_org",
  });
  revalidatePath("/platform");
  return { ok: true };
}

// Хост: сменить email (логин) владельца компании.
export async function setOwnerEmail(
  orgId: string,
  email: string,
): Promise<{ ok: boolean; error?: string }> {
  await requirePlatform();
  if (!email.trim()) return { ok: false, error: "error" };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return { ok: false, error: "notFound" };
  const { error } = await admin.auth.admin.updateUserById(owner.user_id as string, {
    email: email.trim(),
    email_confirm: true,
  });
  if (error) {
    if (/registered|already|exists/i.test(error.message)) return { ok: false, error: "emailExists" };
    return { ok: false, error: error.message };
  }
  revalidatePath("/platform");
  return { ok: true };
}

// Хост: сбросить пароль владельца компании — возвращаем новый случайный.
export async function resetOwnerPassword(
  orgId: string,
): Promise<{ ok: boolean; error?: string; password?: string }> {
  await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return { ok: false, error: "notFound" };
  const password = generatePassword();
  const { error } = await admin.auth.admin.updateUserById(owner.user_id as string, { password });
  if (error) return { ok: false, error: error.message };
  return { ok: true, password };
}

// Пометить обращение/идею как обработанное (платформенный админ).
export async function markFeedbackHandled(id: string, handled: boolean) {
  await requirePlatform();
  const admin = createAdminClient();
  const { error } = await admin.from("feedback_messages").update({ handled }).eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/platform");
  revalidatePath("/", "layout");
}

// Версия ИИ для ФУНКЦИИ платформы (чат/повреждения/жалобы/импорт): ставит
// только платформенный админ. null = вернуться к дефолту функции.
export async function setAiFeatureModel(feature: AiFeature, model: string | null) {
  await requirePlatform();
  if (!AI_FEATURES.includes(feature)) throw new Error("Invalid feature");
  if (model !== null && !isAllowedAiModel(model)) throw new Error("Invalid model");
  const admin = createAdminClient();
  const { error } = model
    ? await admin
        .from("platform_ai_models")
        .upsert({ feature, model, updated_at: new Date().toISOString() })
    : await admin.from("platform_ai_models").delete().eq("feature", feature);
  if (error) throw new Error(error.message);
  invalidateFeatureModelCache();
  revalidatePath("/platform");
}

// Ручная генерация еженедельного отчёта по всем фирмам — только платформенный
// админ. Тот же генератор, что у cron (/api/platform/weekly-report).
export async function generatePlatformReport(): Promise<{ ok: boolean }> {
  await requirePlatform();
  await generateWeeklyReport();
  revalidatePath("/platform");
  return { ok: true };
}

// RLS на organizations разрешает UPDATE только админам самой организации, поэтому
// платформенные правки чужих компаний идут через service-role после requirePlatform().
export async function setOrgLimit(orgId: string, limit: number) {
  const session = await requirePlatform();
  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ vehicle_limit: Math.max(1, Math.round(limit)) })
    .eq("id", orgId);
  if (error) throw new Error(error.message);
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "set_limit",
  });
  revalidatePath("/platform");
}

// Перевозчик компании задаёт ТОЛЬКО провайдер из кабинета платформы (клиенты
// его не видят и не меняют). Свободный текст с пресетами в UI.
export async function setOrgCarrier(orgId: string, carrier: string) {
  const session = await requirePlatform();
  const value = carrier.trim().slice(0, 40);
  if (!value) throw new Error("Empty carrier");
  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ carrier: value })
    .eq("id", orgId);
  if (error) throw new Error(error.message);
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "set_carrier",
  });
  revalidatePath("/platform");
}

// Ключ внешнего сервиса из кабинета владельца. Значение никогда не логируем и
// не возвращаем; в журнал доступа пишем только имя ключа.
export async function setPlatformSecret(
  name: string,
  value: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!(SECRET_NAMES as readonly string[]).includes(name)) {
    return { ok: false, error: "error" };
  }
  const v = value.trim();
  if (!v || v.length > 500) return { ok: false, error: "error" };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error } = await admin.from("platform_secrets").upsert({
    name,
    value: v,
    updated_by: session.userId,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: error.message };
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "set_secret",
    reason: name,
  });
  invalidateSecretCache();
  revalidatePath("/platform");
  return { ok: true };
}

// Убрать ключ из кабинета (сервис вернётся к env-переменной, если она задана).
export async function deletePlatformSecret(
  name: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!(SECRET_NAMES as readonly string[]).includes(name)) {
    return { ok: false, error: "error" };
  }
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error } = await admin.from("platform_secrets").delete().eq("name", name);
  if (error) return { ok: false, error: error.message };
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "delete_secret",
    reason: name,
  });
  invalidateSecretCache();
  revalidatePath("/platform");
  return { ok: true };
}

// Свой ключ сервиса у организации (per-org биллинг Anthropic и т. п.).
// Значение не логируем; в аудит — имя ключа и организация.
export async function setOrgSecret(
  orgId: string,
  name: string,
  value: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!(SECRET_NAMES as readonly string[]).includes(name)) {
    return { ok: false, error: "error" };
  }
  const v = value.trim();
  if (!v || v.length > 500) return { ok: false, error: "error" };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error } = await admin.from("organization_secrets").upsert(
    {
      organization_id: orgId,
      name,
      value: v,
      updated_by: session.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,name" },
  );
  if (error) return { ok: false, error: error.message };
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "set_org_secret",
    reason: name,
  });
  invalidateOrgSecretCache();
  revalidatePath("/platform");
  return { ok: true };
}

export async function deleteOrgSecret(
  orgId: string,
  name: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!(SECRET_NAMES as readonly string[]).includes(name)) {
    return { ok: false, error: "error" };
  }
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error } = await admin
    .from("organization_secrets")
    .delete()
    .eq("organization_id", orgId)
    .eq("name", name);
  if (error) return { ok: false, error: error.message };
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "delete_org_secret",
    reason: name,
  });
  invalidateOrgSecretCache();
  revalidatePath("/platform");
  return { ok: true };
}

// Месячный лимит ИИ по токенам (вход+выход). 0 = ИИ выключен для орг.
export async function setOrgAiTokenLimit(orgId: string, limit: number) {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ ai_token_limit: Math.max(0, Math.round(limit)) })
    .eq("id", orgId);
  if (error) throw new Error(error.message);
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "set_ai_limit",
  });
  revalidatePath("/platform");
}

// Месячный лимит ИИ-вызовов организации. 0 = ИИ выключен для орг.
export async function setOrgAiLimit(orgId: string, limit: number) {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ ai_monthly_limit: Math.max(0, Math.round(limit)) })
    .eq("id", orgId);
  if (error) throw new Error(error.message);
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "set_ai_limit",
  });
  revalidatePath("/platform");
}
