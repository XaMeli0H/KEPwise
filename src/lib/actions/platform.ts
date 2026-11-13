"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { voidMonthPointsForReset } from "@/lib/fuel/reset-points";
import { recomputeFindings } from "@/lib/fuel-audit/findings-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildAuditEvent } from "@/lib/audit/event";
import { authErrorKey } from "@/lib/auth/auth-errors";
import { probeEmailRegistered } from "@/lib/auth/admin-users";
import { siteUrl } from "@/lib/site";
import { cabinetHref, requestHost } from "@/lib/auth/admin-host";
import { requirePlatform, requirePlatformRole } from "@/lib/auth/platform-guard";
import { SCOPE_COOKIE } from "@/lib/auth/scope";
import { setActiveOrgCookie as setPlaceCookie } from "@/lib/auth/active-org-cookie";
import { ensureSupportSession } from "@/lib/platform/support-session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { sendEmail } from "@/lib/email/send";
import { escapeHtml } from "@/lib/email/escape";
import { removeChatObjects } from "@/lib/chat/access-server";
import { chatErrorCode } from "@/lib/chat/rules";
import {
  SECRET_NAMES,
  getOrgSecret,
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
import { setSubscriptionState, type SubscriptionPatch } from "@/lib/billing/mutate-server";
import { extendedPeriodEnd, trialEndsAtFrom } from "@/lib/billing/access";
import { resolveHostBaseUrl } from "@/lib/telematics/kepgeo-host";
import { hasKepgeoKey } from "@/lib/telematics/kepgeo-key";
import { clearCompanyPositions } from "@/lib/telematics/positions-sync";
import type { BriefingTemplate, DiscountKind, SubscriptionStatus } from "@/types/database";

// Гарды `requirePlatformRole` / `requirePlatform` живут в `@/lib/auth/platform-guard`:
// их делят два файла действий (этот и `platform-kepgeo.ts`), а экспорт из файла
// с «use server» сделал бы гард вызываемым из браузера.

// Кука активной организации платформенного админа (30 дней: после входа
// админ попадает туда, где был).
async function setActiveOrgCookie(orgId: string): Promise<void> {
  const store = await cookies();
  // Общий помощник: 30 дней провайдеру и Secure в прод-сборке (08.10).
  setPlaceCookie(store, orgId, true);
  // Вход в организацию — всегда одна локация: «Все локации» прежней не переносим.
  store.delete(SCOPE_COOKIE);
}

/** Доступ провайдера включён? У депо решает головная (128). */
async function supportEnabledFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  org: { support_access_enabled: boolean | null; parent_id: string | null },
): Promise<boolean> {
  if (!org.parent_id) return Boolean(org.support_access_enabled);
  const { data: head } = await supabase
    .from("organizations")
    .select("support_access_enabled")
    .eq("id", org.parent_id)
    .maybeSingle();
  return Boolean(head?.support_access_enabled);
}

// Войти как организация (платформенный админ). Ставит куку + пишет аудит.
// Служебная причина для журнала, когда клиент держит доступ открытым и мы не
// спрашиваем её у оператора. Пустую строку БД не примет (check в миграции 060).
const DEFAULT_ACCESS_REASON = "Доступ открыт клиентом";

// `ensureSupportSession` — в `@/lib/platform/support-session` (общий со сменой
// локации из шапки в `actions/depots.ts`).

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
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, support_access_enabled, parent_id")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  // Доступ по согласию: клиент может отключить поддержку провайдера. Тумблер —
  // свойство компании: у депо читаем головную (128).
  if (!(await supportEnabledFor(supabase, org))) return { ok: false, error: "supportDisabledMsg" };

  // Клиент держит доступ открытым — значит уже разрешил, и причину на каждый
  // заход не спрашиваем (см. entryNeedsReason). В журнал всё равно пишем: он
  // виден клиенту и заменяет письмо. БД требует непустую строку — ставим
  // служебную пометку.
  const why = reason?.trim() || DEFAULT_ACCESS_REASON;

  await setActiveOrgCookie(orgId);
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "enter_org",
    reason: why,
  });
  // Права на редактирование — сразу: отдельный клик «включить поддержку» был
  // ритуалом, а не решением, раз доступ уже открыт. TTL 60 минут и запись в
  // журнале остаются, продление берёт на себя оболочка.
  await ensureSupportSession(supabase, session.userId, orgId, why);
  // Письма о заходе при открытом доступе не шлём — иначе клиент тонет в спаме
  // и перестаёт их читать. Прозрачность держит журнал в его настройках.
  revalidatePath("/", "layout");
  return { ok: true };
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
    .select("id, name, support_access_enabled, parent_id")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  // Клиент уже дал согласие (гонка с тумблером) — запрос не нужен, можно входить.
  // Согласие — свойство КОМПАНИИ (L13, 27.09): у локации читаем головную, а не
  // её собственный флаг, который никто не ставит.
  if (await supportEnabledFor(supabase, org)) return { ok: true, alreadyEnabled: true };
  // Запрос кладём на компанию: одобряет его админ фирмы из любой локации, и
  // включает он тоже флаг компании.
  const companyId = (org.parent_id as string | null) ?? orgId;
  let companyName = org.name as string;
  if (org.parent_id) {
    const { data: head } = await supabase.from("organizations").select("name").eq("id", companyId).maybeSingle();
    if (head?.name) companyName = head.name as string;
  }

  const { error } = await supabase.from("platform_access_requests").insert({
    organization_id: companyId,
    requested_by: session.userId,
    reason: why,
  });
  // 23505 (partial unique «один pending на орг») — запрос уже висит: идемпотентный успех.
  if (error && error.code !== "23505") {
    console.error("[platform/requestSupportAccess]", error.message);
    return { ok: false, error: "error" };
  }
  if (!error) {
    await supabase.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: companyId,
      action: "request_access",
      reason: why,
    });
    // Письмо владельцу — best-effort: баннер он увидит только открыв приложение.
    notifySupportRequest(companyId, companyName, why).catch(() => {});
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
  if (await isDemoOrg(admin, orgId)) return;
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
  // Письмо — на языке интерфейса владельца, не на языке оператора платформы.
  const { data: prof } = await admin
    .from("profiles")
    .select("locale")
    .eq("id", owner.user_id as string)
    .maybeSingle();
  const locale = resolveLocale(prof?.locale as string | null | undefined);
  await sendEmail(
    email,
    tFormat(locale, "mailRequestSubject", { org: orgName }),
    // Название фирмы и причина — чужой текст: в HTML письма только экранированными.
    `<p>${tFormat(locale, "mailRequestBody1", { org: `<b>${escapeHtml(orgName)}</b>` })}</p>` +
      `<p><b>${t(locale, "reasonLabel")}:</b> ${escapeHtml(reason)}</p>` +
      `<p>${t(locale, "mailRequestBody2")}</p>`,
  );
}

// Включить режим поддержки в чужой организации: причина обязательна.
// TTL 60 минут ставит БД (default + check в миграции 060) — expires_at не передаём.
export async function startSupportSession(
  orgId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatformRole();
  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organizations")
    .select("id, support_access_enabled, parent_id")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  if (!(await supportEnabledFor(supabase, org))) return { ok: false, error: "supportDisabledMsg" };

  // Причина обязательна, только когда её осмысленно спрашивать. При открытом
  // доступе оболочка продлевает сессию сама и причины не имеет — ставим ту же
  // служебную пометку, что и при входе.
  await ensureSupportSession(supabase, session.userId, orgId, reason?.trim() || DEFAULT_ACCESS_REASON);
  revalidatePath("/", "layout");
  return { ok: true };
}

// Завершить режим поддержки досрочно.
export async function endSupportSession(orgId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatformRole();
  const supabase = await createClient();
  // Сессии могли открыться и на соседних локациях — сменой локации из шапки
  // (`carrySupportSession`). «Завершить» закрывает режим во ВСЕЙ компании:
  // иначе запись в соседней локации оставалась бы открытой до конца часа.
  const { data: org } = await supabase.from("organizations").select("id, parent_id").eq("id", orgId).maybeSingle();
  // id уходит в строку фильтра `or` — только прочитанный из базы, не из аргумента.
  const companyId = org ? ((org.parent_id as string | null) ?? (org.id as string)) : null;
  const { data: siblings } = companyId
    ? await supabase.from("organizations").select("id").or(`id.eq.${companyId},parent_id.eq.${companyId}`)
    : { data: [] };
  const orgIds = [...new Set([orgId, ...((siblings ?? []) as { id: string }[]).map((r) => r.id)])];
  const { data: ended, error } = await supabase
    .from("platform_support_sessions")
    .update({ ended_at: new Date().toISOString() })
    .eq("admin_user_id", session.userId)
    .in("organization_id", orgIds)
    .is("ended_at", null)
    .select("id, organization_id");
  if (error) return { ok: false, error: error.message };
  // Нечего завершать (двойной клик / TTL истёк) — не пишем ложный support_end в журнал.
  if (!ended?.length) {
    revalidatePath("/", "layout");
    return { ok: true };
  }
  // По строке журнала на каждую локацию: клиент видит журнал своей локации.
  const endedOrgs = [...new Set((ended as { organization_id: string }[]).map((r) => r.organization_id))];
  await supabase.from("platform_access_log").insert(
    endedOrgs.map((id) => ({ admin_user_id: session.userId, organization_id: id, action: "support_end" })),
  );
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function clearActiveOrg() {
  await requirePlatformRole();
  const store = await cookies();
  store.delete("kepwise-active-org");
  store.delete(SCOPE_COOKIE);
  revalidatePath("/", "layout");
  // Выход из компании → кабинет провайдера (один переход). С клиентского хоста —
  // абсолютный адрес админского: кабинета там нет.
  redirect(cabinetHref(requestHost(await headers())));
}

export async function createOrganization(input: {
  name: string;
  ownerEmail: string;
  carrier?: string;
}): Promise<{ ok: boolean; error?: string; email?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();

  const ownerEmail = input.ownerEmail.trim();
  if (!ownerEmail) return { ok: false, error: "ownerEmailRequired" };

  // Владельца создаём ПЕРВЫМ: если email занят или письмо не ушло — компанию не
  // создаём (нет «сирот»). Приглашение = пользователь без пароля + письмо со
  // ссылкой на /auth/callback, где он задаёт пароль сам.
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  // Занятость адреса проверяем ДО письма: inviteUserByEmail не ошибается на
  // адресе с непринятым приглашением — он повторно шлёт письмо и возвращает
  // ЧУЖОГО существующего пользователя. Тогда откат ниже удалил бы живой чужой
  // аккаунт вместе с его членствами и профилем. "unknown" = отказ (без
  // подтверждения «свободен» удалять пользователя при откате нельзя).
  const probe = await probeEmailRegistered(ownerEmail);
  if (probe === "exists") return { ok: false, error: "emailExists" };
  if (probe === "unknown") return { ok: false, error: "error" };

  const { data: created, error: iErr } = await admin.auth.admin.inviteUserByEmail(ownerEmail, {
    redirectTo: `${siteUrl}/auth/callback`,
    // Для письма-приглашения (supabase/templates/invite.html): владелец новой фирмы.
    data: { org_name: input.name.trim(), owner_invite: true },
  });
  if (iErr || !created?.user) return { ok: false, error: authErrorKey(iErr?.message) };
  const ownerUserId = created.user.id;

  // Страховка от гонки: у только что созданного приглашением пользователя
  // членств нет вообще. Есть — вернулся чужой, удалять его нельзя.
  const { data: existingMemberships, error: raceErr } = await admin
    .from("organization_members")
    .select("id")
    .eq("user_id", ownerUserId)
    .limit(1);
  // Fail-closed: выборка не удалась — трактуем как «гонка не исключена», не
  // как «гонки нет», иначе рискуем сделать владельцем новой орги чужого юзера.
  if (raceErr) {
    console.error("[platform/createOrganization] race check failed:", raceErr.message);
    return { ok: false, error: "error" };
  }
  if (existingMemberships?.length) return { ok: false, error: "emailExists" };

  const { data, error } = await supabase
    .from("organizations")
    .insert({
      name: input.name.trim(),
      // Без умолчания: новая фирма без перевозчика, пока его не указали (спек П.2).
      carrier: input.carrier?.trim().slice(0, 40) || null,
    })
    .select("id")
    .single();
  if (error) {
    // Откат: компания не создалась — убираем созданного нами владельца.
    // await обязателен: на Vercel «выстрелил и забыл» промис может не успеть.
    console.error("[platform/createOrganization] org insert failed:", error.message);
    await admin.auth.admin.deleteUser(ownerUserId).catch((e) => {
      console.error("[platform/createOrganization] rollback owner delete failed:", ownerUserId, e);
    });
    return { ok: false, error: "error" };
  }

  // Молчать нельзя: это единственный путь появления владельца. Иначе компания
  // остаётся без владельца, а админ видит «Приглашение отправлено».
  const { error: ownerErr } = await admin.from("organization_members").insert({
    organization_id: data.id,
    user_id: ownerUserId,
    is_owner: true,
    module_access: {},
    is_active: true,
  });
  if (ownerErr) {
    console.error("[platform/createOrganization] owner insert failed:", ownerErr.message);
    // Откат тоже не должен молчать: если он не пройдёт, останется компания без
    // владельца, и это единственный след для диагностики (id и организации, и юзера).
    // Через RPC, а не прямым delete: стражи удаления (162/164, 155/165) запрещают
    // стирать ДТП, штраф с исходом и закрытый инструктаж, и каскад от организации
    // упирался бы в них. Флаг `kepwise.org_delete` ставит только эта функция.
    // У новорождённой компании их ещё нет, но путь удаления в продукте один —
    // второй молча разошёлся бы с первым.
    const { error: orgDelErr } = await admin.rpc("delete_organization_cascade", {
      p_org: data.id,
    });
    if (orgDelErr) {
      console.error(
        "[platform/createOrganization] rollback org delete failed:",
        data.id,
        ownerUserId,
        orgDelErr.message,
      );
    }
    await admin.auth.admin.deleteUser(ownerUserId).catch((e) => {
      console.error(
        "[platform/createOrganization] rollback owner delete failed:",
        data.id,
        ownerUserId,
        e,
      );
    });
    return { ok: false, error: "ownerLinkFailed" };
  }

  // Автотриал 30 дней от даты создания — новая орга сразу с подпиской (trialing).
  try {
    await setSubscriptionState(
      data.id,
      {
        status: "trialing",
        trial_ends_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      },
      { source: "system", eventType: "trial_started" },
    );
  } catch (e) {
    console.error("[platform/createOrganization] trial init failed:", data.id, e);
  }

  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: data.id,
    action: "create_org",
  });
  revalidatePath("/platform");
  return { ok: true, email: ownerEmail };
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

  // Компания с депо удаляется целиком, депо вместе с ней (240, R19): раньше требовали
  // удалять депо по одному, но депо со следами инвентаря (протоколы, списанные вещи —
  // 10 лет) не удаляется вовсе, и такая компания осталась бы неудаляемой. Депо уносит
  // `delete_organization_cascade` головы в той же операции; от случайного клика —
  // подтверждение на экране называет число депо.
  const { data: children, error: childrenErr } = await admin.from("organizations").select("id").eq("parent_id", orgId);
  if (childrenErr) {
    console.error("[platform/deleteOrganization] depots check failed:", childrenErr.message);
    return { ok: false, error: "error" };
  }
  const orgIds = [orgId, ...(children ?? []).map((c) => c.id as string)];

  // Соберём участников до удаления (и депо — они уходят вместе с головой), чтобы потом
  // подчистить их auth-аккаунты. Платформенных среди них не трогаем никогда (L, 27.09):
  // владелец платформы, состоящий в тестовой фирме, при её удалении терял бы свой вход.
  const [{ data: members, error: membersErr }, { data: platformRows, error: platformErr }] = await Promise.all([
    admin.from("organization_members").select("user_id").in("organization_id", orgIds),
    admin.from("platform_admins").select("user_id"),
  ]);
  if (membersErr || platformErr) {
    console.error("[platform/deleteOrganization] members check failed:", (membersErr ?? platformErr)?.message);
    return { ok: false, error: "error" };
  }
  const platformIds = new Set((platformRows ?? []).map((p) => p.user_id as string));
  const userIds = [...new Set((members ?? []).map((m) => m.user_id as string))].filter((id) => !platformIds.has(id));

  // Удаляем через `delete_organization_cascade` (164), а не прямым delete.
  // Стражи удаления держат записи от человека: ДТП не удаляется никогда (164),
  // штраф с исходом — тоже (162), закрытый инструктаж — тоже (153/155). Каскад
  // от `organizations` упирался в них, и фирму, где хоть раз завели ДТП или
  // оплатили штраф, удалить было нельзя вовсе — экран показывал сырой код
  // `accident_not_deletable`. Флаг транзакции, под которым стражи пропускают
  // каскад, ставит ТОЛЬКО эта функция, и execute у неё есть лишь у служебного
  // ключа — того самого, которым мы сюда и пришли после `requirePlatform()`.
  const { error } = await admin.rpc("delete_organization_cascade", { p_org: orgId });
  if (error) {
    console.error("[platform/deleteOrganization]", error.message);
    // 230: заправки фирмы (в голове) ссылаются на карты или машины этого депо — удаление
    // погасило бы привязки и след для HGB. Человеку — что сделать, а не «Ошибка».
    if (error.message.includes("depot_has_fuel")) return { ok: false, error: "errDepotHasFuel" };
    // 232: учёт рабочего времени депо (§ 17 MiLoG, 2 года) — сначала перевести людей.
    if (error.message.includes("depot_has_worktime")) return { ok: false, error: "errDepotHasWorktime" };
    // 240: места депо и их вещи лежат в инвентаре фирмы. DETAIL говорит, что мешает:
    // 'items' — живые вещи (их можно перенести), иначе протоколы, списанные вещи и
    // файлы — их хранят 10 лет, удалить локацию нельзя вовсе.
    if (error.message.includes("depot_has_inventory")) {
      return { ok: false, error: error.details === "items" ? "errDepotHasInventory" : "errDepotHasInventoryRecords" };
    }
    // 249: у ремонтов машин этого депо есть списания со склада мастерской. Склад лежит на
    // голове, списание — след на 10 лет, каскад от депо его бы порвал. Машины сначала
    // переносят в другую локацию (ремонты едут за ними). DETAIL сейчас один —
    // 'stock_history'; появится второй — развести ключи, как у инвентаря выше.
    if (error.message.includes("depot_has_repairs")) return { ok: false, error: "errDepotHasRepairs" };
    return { ok: false, error: "error" };
  }

  // Отказ GoTrue раньше терялся: компания удалена, а аккаунты-сироты оставались
  // без единой строки в логе. Считаем неудачи и говорим о них честно.
  let authFailed = 0;
  for (const uid of userIds) {
    const { data: others, error: othersErr } = await admin
      .from("organization_members")
      .select("id")
      .eq("user_id", uid)
      .limit(1);
    // Fail-closed: упавшая проверка — не «других фирм нет»; аккаунт оставляем
    // и считаем неудачей, чтобы экран не сказал «удалено целиком».
    if (othersErr) {
      authFailed++;
      console.error("[platform/deleteOrganization] others check failed:", uid, othersErr.message);
      continue;
    }
    if (!others || others.length === 0) {
      const { error: dErr } = await admin.auth.admin.deleteUser(uid);
      if (dErr) {
        authFailed++;
        console.error("[platform/deleteOrganization] auth delete failed:", uid, dErr.message);
      }
    }
  }

  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "delete_org",
  });
  revalidatePath("/platform");
  if (authFailed) return { ok: false, error: "error" };
  return { ok: true };
}

// ── Обнулить данные по топливу ───────────────────────────────────────────────
//
// Зачем. Пилотную фирму отдают человеку, который хочет считать топливо СВОИМ
// способом. Без чистого листа он считает поверх чужих данных, а те же файлы
// Hoyer повторно не берутся: и отпечаток файла (`organization_id, file_sha256`),
// и ключ заправки (`organization_id, tx_key`) уникальны внутри организации.
// Локального `db:reset` у облака нет, и до этой кнопки такой возможности не
// было вовсе.
//
// Границы решены владельцем 22.09, ни одна не вкусовая:
//   • СЧЕТА уходят только по отдельной галочке. «Счета хранятся бессрочно» —
//     решение 21.09 (HGB § 257, § 147 AO), и чистка 90 дней их специально
//     обходит (`retention-server.ts`). Молча отменить это кнопкой нельзя,
//     поэтому выбор делается при каждом нажатии, а не настройкой раз и навсегда.
//   • ФАЙЛЫ в бакете `imports` не трогаем. Отпечаток освобождается вместе со
//     строкой, так что повторной загрузке архив не мешает, а для фирмы это может
//     быть единственная копия исходника.
//   • ЦЕНЫ остаются: их вводил бухгалтер руками по бумажному договору, выгрузки
//     цен в продукте нет — вернуть их было бы нечем. А раз остаются цены, остаются
//     и СТАНЦИИ: `fuel_prices.station_id` висит на `on delete cascade`, и удаление
//     станции унесло бы цену по этой станции следом.
//   • ОДОМЕТР не наш: показания снимал человек на обходе, удаление у таблицы
//     отозвано (157), и для аудита это вторая половина входа.
//   • КОМПАНИЯ целиком (230, прогулка п. 5): топливо одно на фирму и лежит в голове,
//     поэтому обнуление — уровня компании. Данные топлива (журнал месяцев аудита, находки,
//     заправки, выписки, счета) уходят из головы; помесячные записи `fuel_entries` живут в локациях и
//     уходят во ВСЕХ локациях компании, точки пробега обходов и телематики остаются.
//     Нажатие на строке депо обнуляет его компанию — подтверждение говорит это прямо
//     и называет число депо. Событие `fuel_reset` пишется в журнал головы.
//
// Атомарности здесь нет и быть не может: admin-клиент ходит через PostgREST, это
// отдельные запросы, а не одна транзакция. Поэтому порядок — от зависимых к
// главным, и операция повторяема: упало на середине — второе нажатие доделает.
// Стражи записи (158/168/170) тут не мешают: первой строкой они пропускают
// служебный ключ, которым кабинет и ходит.
export type FuelResetCounts = {
  findings: number;
  transactions: number;
  statements: number;
  invoices: number;
  invoiceDocs: number;
  entries: number;
};

const ZERO_COUNTS: FuelResetCounts = {
  findings: 0, transactions: 0, statements: 0, invoices: 0, invoiceDocs: 0, entries: 0,
};

/** Голова компании и все её локации (сама голова первой) — граница обнуления (230). */
async function fuelResetScope(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<{ head: string; locations: { id: string; name: string; timezone: string }[] } | null> {
  const head = await headOrgId(admin, orgId);
  const { data, error } = await admin.from("organizations").select("id, name, timezone, parent_id")
    .or(`id.eq.${head},parent_id.eq.${head}`).limit(100);
  if (error) {
    console.error("[platform/fuelReset] company:", error.message);
    return null;
  }
  const rows = (data ?? []) as { id: string; name: string | null; timezone: string | null; parent_id: string | null }[];
  if (!rows.some((o) => o.id === head)) return null;
  const locations = rows
    .sort((a, b) => Number(a.id !== head) - Number(b.id !== head))
    .map((o) => ({ id: o.id, name: o.name ?? "", timezone: o.timezone || "Europe/Berlin" }));
  return { head, locations };
}

/**
 * Сколько строк у компании сейчас. `head: true` — считаем, не вычитывая. Данные топлива — в
 * голове (230), помесячные записи — по всем локациям компании.
 */
async function countFuelRows(
  admin: ReturnType<typeof createAdminClient>,
  head: string,
  locationIds: readonly string[],
): Promise<FuelResetCounts> {
  const one = async (table: string, org: string | readonly string[], extra?: [string, string]) => {
    let q = admin.from(table).select("id", { count: "exact", head: true });
    q = typeof org === "string" ? q.eq("organization_id", org) : q.in("organization_id", [...org]);
    if (extra) q = q.eq(extra[0], extra[1]);
    const { count, error } = await q;
    // Счёт для человека, а не для логики: не прочитали — покажем ноль и скажем
    // об этом в логе, но нажатие из-за этого не запрещаем.
    if (error) console.error("[platform/fuelReset] count", table, error.message);
    return count ?? 0;
  };
  const [findings, transactions, statements, invoices, invoiceDocs, entries] = await Promise.all([
    one("fuel_audit_findings", head),
    one("fuel_transactions", head),
    one("fuel_statements", head, ["source_kind", "umsatzliste_xlsx"]),
    one("fuel_invoices", head),
    one("fuel_statements", head, ["source_kind", "invoice_pdf"]),
    one("fuel_entries", locationIds),
  ]);
  return { findings, transactions, statements, invoices, invoiceDocs, entries };
}

/**
 * Что исчезнет, ДО нажатия. Числа чужой фирмы человек наизусть не знает — это и
 * есть настоящая защита от «не та строка списка», сильнее, чем ввод названия,
 * которое он спишет глазами из той же строки.
 *
 * Считается КОМПАНИЯ (230): `name` — имя головы; `viaDepot` — имя депо, если нажали на
 * его строке (экран говорит, что обнулится вся фирма, а не только это депо).
 */
export async function fuelResetPreview(
  orgId: string,
): Promise<
  | { ok: true; counts: FuelResetCounts; depots: number; name: string; viaDepot: string | null }
  | { ok: false; error: string }
> {
  await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const scope = await fuelResetScope(admin, orgId);
  if (!scope) return { ok: false, error: "error" };
  const [headRow] = scope.locations;
  const clicked = scope.locations.find((o) => o.id === orgId);
  return {
    ok: true,
    counts: await countFuelRows(admin, scope.head, scope.locations.map((o) => o.id)),
    depots: scope.locations.length - 1,
    name: headRow.name,
    viaDepot: orgId !== scope.head ? (clicked?.name ?? "") : null,
  };
}

export async function resetFuelData(
  orgId: string,
  opts: { withInvoices: boolean },
): Promise<{ ok: boolean; error?: string; counts?: FuelResetCounts }> {
  const session = await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  // Компания целиком (230): нажатие на строке депо обнуляет его фирму — об этом сказало
  // подтверждение (`fuelResetPreview.viaDepot`).
  const scope = await fuelResetScope(admin, orgId);
  if (!scope) return { ok: false, error: "error" };
  const head = scope.head;

  const deleted: FuelResetCounts = { ...ZERO_COUNTS };
  let pointsVoided = 0;
  let odometersRestored = 0;
  const failLog = (reason: string) =>
    admin.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: head,
      action: "reset_fuel_failed",
      reason: `${reason} | снесено ${JSON.stringify(deleted)}`,
    });
  // `count: "exact"` вместо `.select("id")`: PostgREST отдаёт не больше тысячи
  // строк, и у фирмы с годом заправок отчёт врал бы «удалено 1000».
  const wipe = async (
    table: string,
    org: string,
    extra?: [string, string],
  ): Promise<{ ok: boolean; n: number; error?: string }> => {
    let q = admin.from(table).delete({ count: "exact" }).eq("organization_id", org);
    if (extra) q = q.eq(extra[0], extra[1]);
    const { count, error } = await q;
    if (error) {
      console.error("[platform/fuelReset] delete", table, error.message);
      return { ok: false, n: 0, error: error.message };
    }
    return { ok: true, n: count ?? 0 };
  };

  // Журнал месяцев аудита — первым: иначе после обнуления и новой загрузки месяц показывал
  // бы «Проверено» по событию от стёртых данных. А обрыв на середине оставит месяц открытым
  // над остатком данных, не закрытым. У людей права удаления из журнала нет вовсе (отозвано
  // миграцией) — стирает только служебный ключ.
  const journal = await wipe("fuel_audit_month_events", head);
  if (!journal.ok) {
    await failLog(`fuel_audit_month_events: ${journal.error ?? "error"}`);
    return { ok: false, error: "error", counts: deleted };
  }

  // Находки ссылаются на заправки, заправки — на выписки (`on delete restrict`).
  // Отсюда порядок; встречная загрузка файла в этот момент уронит шаг выписок на
  // внешнем ключе — отказ честный, повтор доделает. Всё это — в голове компании (230).
  const steps: Array<[keyof FuelResetCounts, string, [string, string]?]> = [
    ["findings", "fuel_audit_findings"],
    ["transactions", "fuel_transactions"],
  ];
  if (opts.withInvoices) {
    steps.push(["invoices", "fuel_invoices"]);
    steps.push(["statements", "fuel_statements", ["source_kind", "umsatzliste_xlsx"]]);
    steps.push(["invoiceDocs", "fuel_statements", ["source_kind", "invoice_pdf"]]);
  } else {
    steps.push(["statements", "fuel_statements", ["source_kind", "umsatzliste_xlsx"]]);
  }

  for (const [key, table, extra] of steps) {
    const r = await wipe(table, head, extra);
    if (!r.ok) {
      // Полдороги хуже, чем ничего, только если об этом молчать: пишем в оба
      // журнала, что успели снести, и называем шаг, на котором встали.
      await failLog(`${table}: ${r.error ?? "error"}`);
      return { ok: false, error: "error", counts: deleted };
    }
    deleted[key] = r.n;
  }

  // Помесячные записи живут в локациях — уходят во всех локациях компании.
  for (const loc of scope.locations) {
    // Точки пробега месячных строк (решение владельца 28.09) — аннулируем ДО удаления строк:
    // после удаления меток уже не с чем сверять, а точка осталась бы считать километры.
    // Точки обходов, актов и телематики не трогаем — только метка строки и её конец месяца.
    const pts = await voidMonthPointsForReset(admin, loc.id, loc.timezone, session.userId);
    if (!pts.ok) {
      console.error("[platform/fuelReset] month points:", loc.id, pts.error);
      await failLog(`vehicle_odometer_entries (${loc.name}): ${pts.error}`);
      return { ok: false, error: "error", counts: deleted };
    }
    pointsVoided += pts.voided;
    // Пробег машин, опущенный аннулированием, помощник уже вернул (QA 28.09, S5).
    odometersRestored += pts.odometersRestored;
    const r = await wipe("fuel_entries", loc.id);
    if (!r.ok) {
      await failLog(`fuel_entries (${loc.name}): ${r.error ?? "error"}`);
      return { ok: false, error: "error", counts: deleted };
    }
    deleted.entries += r.n;
  }

  // Журнал фирмы — в голове, где лежит само топливо: бухгалтер наутро должен видеть причину
  // пустого раздела, а не решать, что программа потеряла данные (обзор компании читает это
  // событие из любой её локации). Пишем служебным ключом — платформенный админ фирме не член.
  const { error: auditErr } = await admin.from("audit_log").insert(
    buildAuditEvent({
      organizationId: head,
      actorId: session.userId,
      entityType: "fuel",
      action: "fuel_reset",
      payload: {
        ...deleted, monthEvents: journal.n, pointsVoided, odometersRestored, withInvoices: opts.withInvoices, by: "platform",
        locations: scope.locations.length,
      },
    }),
  );
  if (auditErr) console.error("[platform/fuelReset] audit_log:", auditErr.message);

  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: head,
    action: "reset_fuel",
    reason: `заправок ${deleted.transactions}, выписок ${deleted.statements}, находок ${deleted.findings}, записей ${deleted.entries} (локаций ${scope.locations.length}), точек пробега аннулировано ${pointsVoided}, пробег возвращён машинам ${odometersRestored}, счетов ${opts.withInvoices ? deleted.invoices : 0}`,
  });
  // Пересчёта находок нет: находки компании сняты целиком вместе с заправками, а «соседних
  // локаций» с топливом с 230 не бывает (до 230 здесь стоял пересчёт депо).
  revalidatePath("/platform");
  return { ok: true, counts: deleted };
}

/**
 * Полный пересчёт аудита топлива фирмы «включая закрытые месяцы» (спек 2026-10-11, § 3.7).
 *
 * Единственный путь догнать закрытый месяц после тихо упавшего фонового пересчёта. Только
 * платформа: проход идёт по всей истории по НЫНЕШНИМ порогам и обходит заморозку закрытых
 * месяцев (решение 11) — закрытый месяц с новыми жёсткими находками откроется снова. Человеку
 * фирмы с правом «Топливо: запись» этот режим не дан (`recomputeAuditNow` закрытое пропускает).
 * `orgId` — любая локация компании: проход один на компанию, к голове его приводит пересчёт.
 */
export async function recomputeAuditIncludingClosed(
  orgId: string,
): Promise<{ ok: boolean; error?: string; written?: number; gone?: number; failed?: number }> {
  const session = await requirePlatform();
  if (typeof orgId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId)) {
    return { ok: false, error: "error" };
  }
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: org, error: orgErr } = await admin.from("organizations").select("id, timezone").eq("id", orgId).maybeSingle();
  if (orgErr || !org) {
    if (orgErr) console.error("[platform/fuelRecompute] organization:", orgErr.message);
    return { ok: false, error: "error" };
  }
  // След — под ГОЛОВОЙ компании, как у «Обнулить топливо»: пересчёт один на фирму, и журнал
  // доступа фирмы читают по голове, из какой бы локации платформа его ни запустила.
  const head = await headOrgId(admin, org.id as string);
  // Исход пишется в журнал и при сбое: проход по всей истории мог успеть переписать находки
  // и открыть закрытые месяцы до того, как упал, — «кто и когда» нужен именно тогда.
  let outcome = "сбой до окончания прохода";
  try {
    const { written, gone, failed } = await recomputeFindings(
      org.id as string, (org.timezone as string | null) || "Europe/Berlin", { includeFrozen: true },
    );
    outcome = `записано ${written}, ушло ${gone}, не записалось ${failed}`;
    revalidatePath("/fuel", "layout");
    return { ok: failed === 0, error: failed > 0 ? "error" : undefined, written, gone, failed };
  } catch (e) {
    console.error("[platform/fuelRecompute]", e);
    return { ok: false, error: "error" };
  } finally {
    const { data: logged, error: logErr } = await admin.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: head,
      action: "recompute_fuel_audit",
      reason: `включая закрытые месяцы: ${outcome}`,
    }).select("id");
    // Отказ вставки — не исключение и не строка в ответе: без проверки след терялся бы молча.
    if (logErr || !logged?.length) {
      console.error("[platform/fuelRecompute] access log not written:", head, outcome, logErr?.message ?? "0 rows");
    }
  }
}

// Хост: сменить email (логин) владельца компании.
/** Головная организация для депо (127): владелец и подписка живут на ней. */
async function headOrgId(admin: ReturnType<typeof createAdminClient>, orgId: string): Promise<string> {
  const { data } = await admin.from("organizations").select("parent_id").eq("id", orgId).maybeSingle();
  return (data?.parent_id as string | null) ?? orgId;
}

/**
 * Публичное демо (212): у демо-компании владелец — заглушка на .invalid, писем
 * ей не шлём и почту входа не меняем (ночной сброс всё равно её пересоздаст).
 * Сбой чтения — «не демо»: живой фирме письмо важнее.
 */
async function isDemoOrg(admin: ReturnType<typeof createAdminClient>, orgId: string): Promise<boolean> {
  const { data } = await admin.from("organizations").select("is_demo").eq("id", orgId).maybeSingle();
  return Boolean(data?.is_demo);
}

export async function setOwnerEmail(
  orgId: string,
  email: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!email.trim()) return { ok: false, error: "error" };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  if (await isDemoOrg(admin, orgId)) return { ok: false, error: "errDemoRestricted" };
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", await headOrgId(admin, orgId))
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return { ok: false, error: "notFound" };
  const { error } = await admin.auth.admin.updateUserById(owner.user_id as string, {
    email: email.trim(),
    email_confirm: true,
  });
  // Сырой текст GoTrue пользователю не показываем — сопоставляем через общий
  // маппер (см. auth-errors.ts), иначе UI замаскирует его в generic "Ошибка".
  if (error) return { ok: false, error: authErrorKey(error.message) };
  // Журнал (M7, 27.09): смена почты входа владельца — ключ ко всей фирме.
  // Адрес в журнал не кладём, только факт.
  await logPlatformAction(session.userId, await headOrgId(admin, orgId), "owner_email_changed");
  revalidatePath("/platform");
  return { ok: true };
}

// Хост: повторно отправить приглашение владельцу (письмо потерялось/в спаме).
// Работает, пока приглашение не принято; принявшему GoTrue ответит email_exists,
// и он меняет пароль сам через «Забыли пароль?» на входе.
export async function resendOwnerInvite(
  orgId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  if (await isDemoOrg(admin, orgId)) return { ok: false, error: "errDemoRestricted" };
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", await headOrgId(admin, orgId))
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return { ok: false, error: "notFound" };

  const { data: found } = await admin.auth.admin.getUserById(owner.user_id as string);
  const email = found?.user?.email;
  if (!email) return { ok: false, error: "notFound" };

  const { error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${siteUrl}/auth/callback`,
  });
  if (error) return { ok: false, error: authErrorKey(error.message) };
  await logPlatformAction(session.userId, await headOrgId(admin, orgId), "owner_invite_resent");
  return { ok: true };
}

// Пометить обращение/идею как обработанное (платформенный админ).
export async function markFeedbackHandled(id: string, handled: boolean) {
  await requirePlatform();
  const admin = createAdminClient();
  const { error } = await admin.from("feedback_messages").update({ handled }).eq("id", id);
  // Код, а не текст базы: Error стирается в прод-сборке (L14, 27.09).
  if (error) {
    console.error("[platform/markFeedbackHandled]", error.message);
    throw new ActionError("error");
  }
  revalidatePath("/platform");
  revalidatePath("/", "layout");
}

// Жалобы на сообщения чата (274, спек § 5). Читаем жалобу служебным ключом:
// организация нужна для журнала доступа — фирма видит строку в «Настройках».
async function chatReportOf(admin: ReturnType<typeof createAdminClient>, id: string) {
  if (typeof id !== "string" || !id) throw new ActionError("errValueUnsupported");
  const { data, error } = await admin
    .from("company_chat_reports")
    .select("id, organization_id, message_id")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[platform/chatReport]", error.message);
    throw new ActionError("error");
  }
  if (!data) throw new ActionError("errRecordGone");
  return data as { id: string; organization_id: string; message_id: string | null };
}

// «Разобрано» — только функцией базы: она же снимает снимок стёртого автора.
export async function markChatReportHandled(id: string, handled: boolean): Promise<void> {
  const session = await requirePlatform();
  const admin = createAdminClient();
  const report = await chatReportOf(admin, id);
  const { error } = await admin.rpc("chat_report_set_handled", {
    p_id: report.id,
    p_admin: session.userId,
    p_handled: handled === true,
  });
  if (error) {
    console.error("[platform/markChatReportHandled]", error.message);
    throw new ActionError(chatErrorCode(error.message) === "not_found" ? "errRecordGone" : "error");
  }
  await logPlatformAction(session.userId, report.organization_id, "chat_report_handled");
  revalidatePath("/platform");
}

// Удалить сообщение по жалобе: без окна 3 часа и без членства в фирме (жалоба —
// обращение сотрудника самой фирмы). Уже удалено — повторный клик безвреден.
export async function deleteReportedMessage(reportId: string): Promise<{ ok: true; alreadyDeleted: boolean }> {
  const session = await requirePlatform();
  const admin = createAdminClient();
  const report = await chatReportOf(admin, reportId);
  let live = false;
  if (report.message_id) {
    const { data, error } = await admin
      .from("company_chat_messages")
      .select("id, deleted_at")
      .eq("id", report.message_id)
      .eq("organization_id", report.organization_id)
      .maybeSingle();
    if (error) {
      console.error("[platform/deleteReportedMessage]", error.message);
      throw new ActionError("error");
    }
    live = Boolean(data && !(data as { deleted_at: string | null }).deleted_at);
  }
  if (!live) return { ok: true, alreadyDeleted: true };
  const { data, error } = await admin.rpc("chat_platform_delete_message", { p_report: report.id });
  if (error) {
    console.error("[platform/deleteReportedMessage]", error.message);
    throw new ActionError(chatErrorCode(error.message) === "not_found" ? "errRecordGone" : "error");
  }
  await removeChatObjects(((data as unknown[] | null) ?? []).filter((p): p is string => typeof p === "string"));
  await logPlatformAction(session.userId, report.organization_id, "chat_report_delete");
  revalidatePath("/platform");
  return { ok: true, alreadyDeleted: false };
}

// Версия ИИ для ФУНКЦИИ платформы (чат/повреждения/жалобы/импорт): ставит
// только платформенный админ. null = вернуться к дефолту функции.
export async function setAiFeatureModel(feature: AiFeature, model: string | null) {
  await requirePlatform();
  if (!AI_FEATURES.includes(feature)) throw new ActionError("error");
  if (model !== null && !isAllowedAiModel(model)) throw new ActionError("error");
  const admin = createAdminClient();
  const { error } = model
    ? await admin
        .from("platform_ai_models")
        .upsert({ feature, model, updated_at: new Date().toISOString() })
    : // Ноль строк — версия и так была по умолчанию: цель достигнута, это не ошибка.
      // Служебный ключ RLS не проходит, поэтому «пусто» здесь не означает отказ политики.
      await admin.from("platform_ai_models").delete().eq("feature", feature).select("feature");
  // Код, а не текст базы: Error стирается в прод-сборке (L14, 27.09).
  if (error) {
    console.error("[platform/setAiFeatureModel]", error.message);
    throw new ActionError("error");
  }
  invalidateFeatureModelCache();
  revalidatePath("/platform");
}

// Ручная генерация еженедельного отчёта по всем фирмам — только платформенный
// админ. Тот же генератор, что у cron (/api/platform/weekly-report).
// Результатом, а не исключением: в прод-сборке Next стирает текст ошибки, и
// кнопка молча ничего не делала (27.09, «тыкаю — ответа нету»). Причину видит
// только платформенный админ, поэтому короткий текст сбоя отдаём как есть.
export async function generatePlatformReport(): Promise<
  { ok: true } | { ok: false; code: "platformReportsNoKey" | "platformReportsFailed"; detail?: string }
> {
  await requirePlatform();
  try {
    await generateWeeklyReport();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[platform] weekly report failed:", message);
    if (message.includes("ANTHROPIC_API_KEY")) return { ok: false, code: "platformReportsNoKey" };
    return { ok: false, code: "platformReportsFailed", detail: message.slice(0, 200) };
  }
  revalidatePath("/platform");
  return { ok: true };
}


// Перевозчик компании задаёт ТОЛЬКО провайдер из кабинета платформы (клиенты
// его не видят и не меняют). Свободный текст с пресетами в UI.
export async function setOrgCarrier(orgId: string, carrier: string) {
  const session = await requirePlatform();
  const value = carrier.trim().slice(0, 40);
  if (!value) throw new ActionError("error");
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

/**
 * KEPgeo фирме включает платформа (180): у кого нет нашей телематики — нет и
 * KEPgeo. Одно действие делает всё, что иначе фирма собирала бы руками в
 * «Настройки → Телематика»: флаг на компании, ключ `/v1` в секрете фирмы,
 * подключение провайдера. Выключение снимает флаг и гасит подключение, ключ
 * остаётся — включить обратно можно без повторной выдачи ключа в KEPgeo.
 *
 * Границы (прогон 25.09):
 *  - у фирмы живой Reveal/Geotab — не перебиваем молча: отказ, пока кабинет
 *    не подтвердит замену явно (`replace`) и не даст ключ; прежние креды при
 *    замене стираются, и это сказано словами;
 *  - «ключ есть» значит именно ключ KEPgeo в секрете, а не логин Reveal;
 *  - новый ключ или выключение стирают точки: они принадлежат ключу, с
 *    которым их получили, и могли оказаться чужой фирмой.
 *
 * Только компании: подключение живёт у неё, депо наследуют (спек 25.09).
 */
export async function setOrgKepgeo(
  orgId: string,
  input: { enabled: boolean; apiKey?: string; replace?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const admin = createAdminClient();
  const { data: org } = await admin.from("organizations").select("id, parent_id").eq("id", orgId).maybeSingle();
  if (!org) return { ok: false, error: "error" };
  if (org.parent_id) return { ok: false, error: "orgKepgeoDepot" };
  const { data: conn } = await admin
    .from("telematics_connections")
    .select("provider, enabled")
    .eq("organization_id", orgId)
    .maybeSingle();
  const otherProvider = Boolean(conn && conn.provider !== "kepgeo" && conn.provider !== "none");

  if (input.enabled) {
    const key = (input.apiKey ?? "").trim();
    if (key.length > 500) return { ok: false, error: "error" };
    if (otherProvider && !input.replace) return { ok: false, error: "orgKepgeoOtherProvider" };
    // Без ключа включаем только там, где ключ KEPgeo уже лежит (повторное
    // включение); чужой провайдер заменяем только с новым ключом.
    if (!key && (otherProvider || !hasKepgeoKey(await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS")))) {
      return { ok: false, error: "orgKepgeoNeedKey" };
    }
    if (key) {
      const { error } = await admin.from("organization_secrets").upsert(
        {
          organization_id: orgId,
          name: "TELEMATICS_CREDENTIALS",
          value: JSON.stringify({ apiKey: key }),
          updated_by: session.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "organization_id,name" },
      );
      if (error) return { ok: false, error: error.message };
      invalidateOrgSecretCache();
      // Точки прежнего ключа — не этого: стираем до первого синка новым.
      await clearCompanyPositions(orgId);
    }
    // Подключение — как из настроек фирмы, но статус синка не трогаем: если
    // оно уже было, история «последний синк» остаётся.
    const { error: connError } = await admin.from("telematics_connections").upsert(
      { organization_id: orgId, provider: "kepgeo", enabled: true, config: { baseUrl: resolveHostBaseUrl() } },
      { onConflict: "organization_id" },
    );
    if (connError) return { ok: false, error: connError.message };
  } else {
    // Гасим, не удаляем: привязки машин и статусы переживут паузу. Точки —
    // нет: выключенная фирма не должна держать координаты, которые ей
    // больше не показывают.
    await admin.from("telematics_connections").update({ enabled: false }).eq("organization_id", orgId).eq("provider", "kepgeo");
    await clearCompanyPositions(orgId);
  }

  const { error } = await admin.from("organizations").update({ kepgeo_enabled: input.enabled }).eq("id", orgId);
  if (error) return { ok: false, error: error.message };
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: input.enabled ? (input.replace ? "kepgeo_replace" : "kepgeo_enable") : "kepgeo_disable",
  });
  revalidatePath("/platform");
  return { ok: true };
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
  const { data: gone, error } = await admin.from("platform_secrets").delete().eq("name", name).select("name");
  if (error) return { ok: false, error: error.message };
  // Ключа уже не было (второй клик, соседняя вкладка) — итог тот же, но в журнал
  // доступа «удалил ключ» не пишем: удаления не было.
  if (gone?.length) {
    await admin.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: null,
      action: "delete_secret",
      reason: name,
    });
  }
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
  const { data: gone, error } = await admin
    .from("organization_secrets")
    .delete()
    .eq("organization_id", orgId)
    .eq("name", name)
    .select("id");
  if (error) return { ok: false, error: error.message };
  // Ключа у фирмы уже не было — в журнал доступа «удалил» не пишем: удаления не было.
  if (gone?.length) {
    await admin.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: orgId,
      action: "delete_org_secret",
      reason: name,
    });
  }
  invalidateOrgSecretCache();
  revalidatePath("/platform");
  return { ok: true };
}

// Месячный лимит ИИ по токенам (вход+выход). 0 = ИИ выключен для орг.
export async function setOrgAiTokenLimit(orgId: string, limit: number) {
  const session = await requirePlatform();
  // Платформенный UPDATE чужой орг — только через admin-клиент: RLS (после миграции 060)
  // разрешает UPDATE organizations лишь org-admin/support-сессии, иначе молча 0 строк.
  const supabase = createAdminClient();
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
  // Платформенный UPDATE чужой орг — только через admin-клиент (см. setOrgAiTokenLimit).
  const supabase = createAdminClient();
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

// ─────────────────────────────────────────────────────────────────────────────
// Подписки · скидки (миграция 072). Все действия: requirePlatform() (+aal2) →
// setSubscriptionState (service role: пишет subscriptions + append-only
// subscription_events) → platform_access_log → revalidate. Купоны — через RLS-клиент
// (политика coupons пускает is_platform_admin()); погашение — атомарный RPC redeem_coupon.
// ─────────────────────────────────────────────────────────────────────────────
async function logPlatformAction(userId: string, orgId: string | null, action: string) {
  const supabase = await createClient();
  await supabase.from("platform_access_log").insert({
    admin_user_id: userId,
    organization_id: orgId,
    action,
  });
}

export async function setOrgSubscriptionStatus(orgId: string, status: SubscriptionStatus) {
  const session = await requirePlatform();
  const patch: SubscriptionPatch = { status };
  // Фиксируем момент входа в read-only; при активации сбрасываем метку.
  if (status === "read_only") patch.read_only_since = new Date().toISOString();
  if (status === "active") patch.read_only_since = null;
  await setSubscriptionState(orgId, patch, {
    source: "platform",
    actorUserId: session.userId,
    eventType: "status_changed",
  });
  await logPlatformAction(session.userId, orgId, "set_subscription");
  revalidatePath("/platform");
}

// Продлить/выдать доступ: ставит active и наращивает current_period_end на `days` дней
// (от max(текущий конец, сейчас)), сбрасывает read_only_since. Кнопки «+30/+90/+365».
export async function extendAccess(
  orgId: string,
  days: number,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const safeDays = Math.max(1, Math.round(days));
  try {
    const admin = createAdminClient();
    const { data: sub } = await admin
      .from("subscriptions")
      .select("current_period_end")
      .eq("organization_id", orgId)
      .maybeSingle();
    const nextEnd = extendedPeriodEnd(sub?.current_period_end ?? null, new Date(), safeDays);
    await setSubscriptionState(
      orgId,
      { status: "active", current_period_end: nextEnd, read_only_since: null },
      {
        source: "platform",
        actorUserId: session.userId,
        eventType: "reactivated",
        metadata: { extended_days: safeDays },
      },
    );
    await logPlatformAction(session.userId, orgId, "set_subscription");
    revalidatePath("/platform");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "error" };
  }
}

export async function setOrgTrialDates(orgId: string, trialEndsAt: string | null) {
  const session = await requirePlatform();
  await setSubscriptionState(orgId, {
    trial_ends_at: trialEndsAt || null,
  }, { source: "platform", actorUserId: session.userId });
  await logPlatformAction(session.userId, orgId, "set_subscription");
  revalidatePath("/platform");
}

export async function setOrgManualDiscount(
  orgId: string,
  kind: DiscountKind | null,
  value: number | null,
  note: string | null,
) {
  const session = await requirePlatform();
  await setSubscriptionState(orgId, {
    manual_discount_kind: kind,
    manual_discount_value: kind ? Math.max(0, Math.round(value ?? 0)) : null,
    manual_discount_note: note?.trim() || null,
  }, { source: "platform", actorUserId: session.userId, eventType: "discount_applied" });
  await logPlatformAction(session.userId, orgId, "set_discount");
  revalidatePath("/platform");
}

export async function createCoupon(input: {
  code: string;
  kind: DiscountKind;
  value: number;
  appliesTo: "monthly" | "annual" | "both";
  maxRedemptions: number | null;
  validUntil: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const code = input.code.trim().toUpperCase();
  if (!code) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("coupons").insert({
    code,
    kind: input.kind,
    value: Math.max(0, Math.round(input.value)),
    applies_to: input.appliesTo,
    max_redemptions:
      input.maxRedemptions != null ? Math.max(0, Math.round(input.maxRedemptions)) : null,
    valid_until: input.validUntil || null,
    created_by: session.userId,
  });
  if (error) {
    return { ok: false, error: /duplicate|unique/i.test(error.message) ? "couponDuplicate" : error.message };
  }
  await logPlatformAction(session.userId, null, "create_coupon");
  revalidatePath("/platform");
  return { ok: true };
}

export async function expireCoupon(couponId: string) {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { error } = await supabase.from("coupons").update({ active: false }).eq("id", couponId);
  if (error) throw new Error(error.message);
  await logPlatformAction(session.userId, null, "create_coupon");
  revalidatePath("/platform");
}

export async function applyCouponToOrg(
  orgId: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const admin = createAdminClient();
  const normalized = code.trim().toUpperCase();
  const { data: coupon } = await admin
    .from("coupons")
    .select("id, applies_to")
    .eq("code", normalized)
    .maybeSingle();
  if (!coupon) return { ok: false, error: "couponInvalid" };
  // Оплата только помесячная (01.10): купон «только ежегодно» не к чему применить —
  // погашенный, он молча ничего бы не дал.
  if (coupon.applies_to === "annual") return { ok: false, error: "couponInvalid" };
  // Атомарное погашение (защита max_redemptions / повторного погашения орг).
  const { data: redeemed, error: rpcErr } = await admin.rpc("redeem_coupon", {
    p_coupon_id: coupon.id,
    p_org_id: orgId,
    p_user_id: session.userId,
  });
  if (rpcErr) return { ok: false, error: rpcErr.message };
  if (!redeemed) return { ok: false, error: "couponInvalid" };
  await setSubscriptionState(orgId, { coupon_id: coupon.id as string }, {
    source: "platform",
    actorUserId: session.userId,
    eventType: "coupon_redeemed",
    metadata: { code: normalized },
  });
  await logPlatformAction(session.userId, orgId, "set_discount");
  revalidatePath("/platform");
  return { ok: true };
}

/**
 * Исключить день замера из счёта (213, решение владельца 01.10): ошибочный импорт
 * или дубль, уже попавший в ночной замер. Строку замера править нельзя (142) —
 * пишем событие с причиной; последнее событие дня решает, «Вернуть» — тоже событие.
 * Только платформа: основание счёта клиент сам не меняет.
 */
export async function setVehicleDayExcluded(
  orgId: string,
  day: string,
  exclude: boolean,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: "error" };
  const why = reason.trim();
  if (exclude && !why) return { ok: false, error: "billingDayReasonRequired" };
  const admin = createAdminClient();
  // День должен быть замером этой компании: иначе событие повисло бы в воздухе.
  const { data: row } = await admin
    .from("organization_vehicle_days")
    .select("day")
    .eq("organization_id", orgId)
    .eq("day", day)
    .maybeSingle();
  if (!row) return { ok: false, error: "notFound" };
  const { error } = await admin.from("organization_vehicle_day_events").insert({
    organization_id: orgId,
    day,
    action: exclude ? "exclude" : "include",
    reason: exclude ? why.slice(0, 300) : "",
    actor_id: session.userId,
  });
  if (error) return { ok: false, error: error.message };
  await logPlatformAction(session.userId, orgId, "set_subscription");
  revalidatePath("/platform");
  return { ok: true };
}

// Единое сохранение всех полей-настроек карточки компании одной кнопкой:
// поля организации (перевозчик, лимиты ИИ/токенов) + блок подписки. Числа машин и
// цикла здесь нет (01.10): счёт месяца — по факту автопарка, оплата только помесячно;
// годовые договоры доживают свой срок, их `billing_cycle` форма не перезаписывает.
// Подписку трогаем ТОЛЬКО если передана (UI шлёт её лишь при реальном изменении —
// иначе grandfathered-орг случайно не создаст строку подписки).
export async function saveOrgSettings(
  orgId: string,
  input: {
    carrier: string;
    aiMonthlyLimit: number;
    aiTokenLimit: number;
    subscription?: {
      status: SubscriptionStatus;
      /** Цена этой фирмы в центах; null — общий прайс из pricing.ts. */
      basePriceCents: number | null;
      perVehiclePriceCents: number | null;
      /** Моменты конца доступа (validUntilToIso): дата «до D» = начало D+1 в поясе компании. */
      trialEndsAt: string | null;
      currentPeriodEnd: string | null;
      manualDiscountKind: DiscountKind | null;
      manualDiscountValue: number | null;
    } | null;
  },
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  // Платформенный UPDATE чужой орг — только через admin-клиент: иначе RLS молча теряет
  // запись полей орг (лимиты/carrier/ИИ) при сохранении карточки чужой компании,
  // а функция всё равно вернёт ok:true. Подписка и так идёт через setSubscriptionState.
  const supabase = createAdminClient();

  const { error } = await supabase
    .from("organizations")
    .update({
      carrier: input.carrier.trim() || null,
      ai_monthly_limit: Math.max(0, Math.round(input.aiMonthlyLimit)),
      ai_token_limit: Math.max(0, Math.round(input.aiTokenLimit)),
    })
    .eq("id", orgId);
  if (error) return { ok: false, error: error.message };

  if (input.subscription) {
    const s = input.subscription;
    const patch: SubscriptionPatch = {
      status: s.status,
      base_price_cents: s.basePriceCents != null ? Math.max(0, Math.round(s.basePriceCents)) : null,
      per_vehicle_price_cents:
        s.perVehiclePriceCents != null ? Math.max(0, Math.round(s.perVehiclePriceCents)) : null,
      trial_ends_at: s.trialEndsAt,
      // grace_ends_at не пишем: отсрочки нет с 24.07, колонка осталась без дела.
      current_period_end: s.currentPeriodEnd,
      manual_discount_kind: s.manualDiscountKind,
      manual_discount_value: s.manualDiscountKind
        ? Math.max(0, Math.round(s.manualDiscountValue ?? 0))
        : null,
    };
    if (s.status === "read_only") patch.read_only_since = new Date().toISOString();
    if (s.status === "active") patch.read_only_since = null;
    // «Пробный»: конец триала со дня создания (created_at + 30д), если не задан вручную;
    // оплаченный период очищаем (у триала его нет). Бэкстоп, если клиент не подставил.
    if (s.status === "trialing") {
      patch.read_only_since = null;
      patch.current_period_end = null;
      if (!patch.trial_ends_at) {
        const { data: orgRow } = await supabase
          .from("organizations")
          .select("created_at")
          .eq("id", orgId)
          .maybeSingle();
        patch.trial_ends_at = trialEndsAtFrom((orgRow?.created_at as string | null) ?? null);
      }
    }
    try {
      await setSubscriptionState(orgId, patch, {
        source: "platform",
        actorUserId: session.userId,
        eventType: "status_changed",
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "error" };
    }
  }

  await logPlatformAction(session.userId, orgId, "set_org_settings");
  revalidatePath("/platform");
  return { ok: true };
}

// История списаний: платформенный админ вносит платёж вручную (service role).
// amountCents уже в центах. Пишем и аудит-событие в subscription_events.
export async function addSubscriptionCharge(
  orgId: string,
  input: { amountCents: number; chargedAt: string | null; status: string; note: string | null },
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const admin = createAdminClient();

  const { data: sub } = await admin
    .from("subscriptions")
    .select("id, currency")
    .eq("organization_id", orgId)
    .maybeSingle();

  const { error } = await admin.from("subscription_charges").insert({
    organization_id: orgId,
    subscription_id: sub?.id ?? null,
    amount_cents: Math.max(0, Math.round(input.amountCents)),
    currency: sub?.currency ?? "EUR",
    status: ["paid", "pending", "refunded", "failed"].includes(input.status) ? input.status : "paid",
    method: "manual",
    charged_at: input.chargedAt || new Date().toISOString(),
    note: input.note?.trim() || null,
    created_by: session.userId,
  });
  if (error) return { ok: false, error: error.message };

  await admin.from("subscription_events").insert({
    organization_id: orgId,
    subscription_id: sub?.id ?? null,
    event_type: "charge_added",
    source: "platform",
    actor_user_id: session.userId,
    metadata: { amount_cents: Math.round(input.amountCents), status: input.status },
  });
  await logPlatformAction(session.userId, orgId, "add_charge");
  revalidatePath("/platform");
  return { ok: true };
}

// Удаление ошибочной записи списания (service role). След — в истории подписки
// (qa 01.10): клиент мог уже видеть строку у себя, и «куда делась» должно быть видно.
export async function deleteSubscriptionCharge(
  chargeId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("subscription_charges")
    .select("organization_id, subscription_id, amount_cents, status, note, charged_at")
    .eq("id", chargeId)
    .maybeSingle();
  if (!row) return { ok: false, error: "notFound" };
  const { data: gone, error } = await admin.from("subscription_charges").delete().eq("id", chargeId).select("id");
  if (error) return { ok: false, error: error.message };
  if (!gone?.length) return { ok: false, error: "notFound" };
  await admin.from("subscription_events").insert({
    organization_id: row.organization_id,
    subscription_id: row.subscription_id ?? null,
    event_type: "charge_deleted",
    source: "platform",
    actor_user_id: session.userId,
    metadata: { amount_cents: row.amount_cents, status: row.status, note: row.note, charged_at: row.charged_at },
  });
  await logPlatformAction(session.userId, row.organization_id as string, "add_charge");
  revalidatePath("/platform");
  return { ok: true };
}

/**
 * Статус записанного списания (qa 01.10): счёт за месяц пишется «ожидает», и до
 * этого его можно было перевести в «оплачено» только удалением и повторным
 * вводом — с риском потерять пометку месяца и выставить месяц дважды.
 */
export async function setSubscriptionChargeStatus(
  chargeId: string,
  status: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  if (!["paid", "pending", "refunded", "failed"].includes(status)) return { ok: false, error: "error" };
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("subscription_charges")
    .select("organization_id, subscription_id, status")
    .eq("id", chargeId)
    .maybeSingle();
  if (!row) return { ok: false, error: "notFound" };
  if (row.status === status) return { ok: true };
  const { data: saved, error } = await admin
    .from("subscription_charges")
    .update({ status })
    .eq("id", chargeId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!saved?.length) return { ok: false, error: "notFound" };
  await admin.from("subscription_events").insert({
    organization_id: row.organization_id,
    subscription_id: row.subscription_id ?? null,
    event_type: "charge_status_changed",
    source: "platform",
    actor_user_id: session.userId,
    metadata: { charge_id: chargeId, from: row.status, to: status },
  });
  await logPlatformAction(session.userId, row.organization_id as string, "add_charge");
  revalidatePath("/platform");
  return { ok: true };
}

/** Снять промокод с подписки (qa 01.10): ошибочно применённый купон иначе входил в каждый счёт. */
export async function removeCouponFromOrg(orgId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  await setSubscriptionState(orgId, { coupon_id: null }, {
    source: "platform",
    actorUserId: session.userId,
    eventType: "coupon_removed",
  });
  await logPlatformAction(session.userId, orgId, "set_discount");
  revalidatePath("/platform");
  return { ok: true };
}

// ── Материалы инструктажей (библиотека, миграция 166) ────────────────────────
//
// Реестр общих образцов лежит вне организаций (таблица без organization_id,
// RLS без политик), поэтому и читается служебным клиентом после requirePlatform().
//
// Загрузки новой редакции здесь НЕТ намеренно: у server actions тело ограничено
// 2 МБ (`serverActions.bodySizeLimit` в next.config.ts), а бланк — до 20 МБ.
// Напрямую в бакет из браузера тоже нельзя: политик на него нет по построению.
// Поэтому файл принимает маршрут /api/platform/briefing-templates — тем же
// гардом и тем же служебным клиентом.
/**
 * Строка реестра для экрана кабинета: перечисляем поля поимённо, а не `*`.
 * `storage_path` и `created_by` наружу не нужны вовсе — путь в приватном бакете
 * и id платформенного админа экран не рисует, а в payload страницы они уезжали
 * бы при каждом открытии кабинета.
 */
export type BriefingTemplateListRow = Pick<
  BriefingTemplate,
  "id" | "category" | "variant" | "locale" | "edition_date" | "version_label" | "file_name"
>;

export async function listBriefingTemplates(): Promise<BriefingTemplateListRow[]> {
  await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    throw new ActionError("serviceKeyMissing");
  }
  const { data, error } = await admin
    .from("briefing_templates")
    .select("id, category, variant, locale, edition_date, version_label, file_name")
    .order("category")
    .order("variant")
    .order("locale")
    .order("edition_date", { ascending: false });
  if (error) throw new ActionError("error");
  return (data ?? []) as BriefingTemplateListRow[];
}
