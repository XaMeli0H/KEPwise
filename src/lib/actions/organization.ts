"use server";

import { revalidatePath } from "next/cache";
import { supportRequestOrgIds } from "@/lib/auth/support-request";
import { explainDbError } from "./explain-error";
import { ActionError } from "@/lib/actions/action-error";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin, assertCanWrite, canEditModule, assertNotDemo } from "@/lib/auth/session";
import { isPickScope } from "@/lib/auth/scope";
import type { SessionContext } from "@/types/database";
import { EUROPE_TIMEZONES } from "@/lib/i18n/datetime";

// Примечание: AVV-принятие и тумблеры доступа поддержки НЕ гейтятся биллингом —
// это правовое согласие / сервисные действия, они должны оставаться доступны даже
// в read-only (иначе можно запереть онбординг/поддержку). Гейтим только правку настроек.
//
// «Все локации» (08.10) — другое дело: это не подписка, а режим только чтения.
// Согласия и тумблеры компании в общем виде отказывают явно (`allLocPickToEdit`),
// хотя от выбранной локации не зависят: обещание «в общем виде ничего не
// меняется» должно быть правдой без исключений. Биллинг-гейт им по-прежнему не
// ставим — отказ только по режиму, выход — одна выбранная локация.

/**
 * Настройки компании (145/149): админ ИЛИ право «Настройки компании: изменять».
 * Триггер `organizations_column_rights` (149) проверяет то же по колонкам.
 * Согласия (AVV, доступ провайдера) сюда не относятся — их подписывает только
 * член-владелец/админ, см. ниже.
 */
async function requireOrgEdit(): Promise<SessionContext & { organization: NonNullable<SessionContext["organization"]> }> {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  // Демо (212): имя и настройки общей фирмы посетитель не меняет — даже если право выдано.
  assertNotDemo(session);
  if (!canEditModule(session, "org")) {
    assertCanWrite(session);
    throw new ActionError("Forbidden");
  }
  return session as SessionContext & { organization: NonNullable<SessionContext["organization"]> };
}

// Доступ провайдера «по согласию»: клиент включает/выключает поддержку. Только админ-область.
export async function setSupportAccess(enabled: boolean) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new ActionError("Forbidden");
  // Согласие даёт клиент, не провайдер: у сессии поддержки/наблюдателя членства нет.
  if (!session.membership) throw new ActionError("Forbidden");
  if (isPickScope(session)) throw new ActionError("allLocPickToEdit");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({
      support_access_enabled: enabled,
      // Фиксируем момент согласия при включении.
      ...(enabled ? { support_consent_at: new Date().toISOString() } : {}),
    })
    // Доступ провайдера — свойство компании: у депо пишем в головную (127).
    .eq("id", session.company?.id ?? session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings", "layout");
}

// Выключатель всех ИИ-функций фирмы (216, BetrVG §87). Как согласие на доступ
// провайдера: только админ фирмы своим аккаунтом, на компанию (депо следует за
// ней), биллингом не гейтится — выключить ИИ можно и в read-only. Провайдер в
// сессии поддержки не меняет: решение фирмы и её Betriebsrat. Триггер 216 держит то же.
export async function setAiEnabled(enabled: boolean) {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new ActionError("Forbidden");
  if (!session.membership) throw new ActionError("Forbidden");
  assertNotDemo(session);
  if (isPickScope(session)) throw new ActionError("allLocPickToEdit");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ ai_enabled: enabled })
    .eq("id", session.company?.id ?? session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  // Кнопка ассистента живёт в оболочке — её состояние меняется на всех страницах.
  revalidatePath("/", "layout");
}

// Решение по запросу поддержки на наблюдение (миграция 062). Только реальный
// владелец/админ клиента: платформенный оператор без членства (наблюдатель или
// активная support-сессия) одобрить собственный запрос не может — этот гейт
// дублируется на слое БД хелпером current_user_is_org_admin_direct.
async function decideSupportRequest(
  requestId: string,
  approve: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionContext();
  const m = session?.membership;
  if (!session?.organization || !m || !(m.is_owner || m.module_access?.admin === "edit")) {
    throw new ActionError("Forbidden");
  }
  // Код в ответе, как у остальных отказов этого действия: баннер показывает его тут же.
  if (isPickScope(session)) return { ok: false, error: "allLocPickToEdit" };
  const supabase = await createClient();
  // Атомарный «захват» решения: проигравший в гонке (второй админ, двойной клик)
  // получает 0 строк — статус уже не pending.
  const { data: decided, error } = await supabase
    .from("platform_access_requests")
    .update({
      status: approve ? "approved" : "rejected",
      decided_by: session.userId,
      decided_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    // Запрос лежит на компании или на любой своей локации (L13, 27.09).
    .in("organization_id", supportRequestOrgIds(session))
    .eq("status", "pending")
    .select("id");
  if (error) return { ok: false, error: explainDbError(error) };
  if (!decided?.length) return { ok: false, error: "supportRequestDecided" };

  if (approve) {
    // Как setSupportAccess: включаем доступ и фиксируем момент согласия.
    // Падение здесь = fail-closed (запрос approved, но доступа нет) —
    // лечится тумблером поддержки в настройках.
    const { error: orgErr } = await supabase
      .from("organizations")
      .update({ support_access_enabled: true, support_consent_at: new Date().toISOString() })
      // Доступ провайдера — свойство компании (127/128).
      .eq("id", session.company?.id ?? session.organization.id);
    if (orgErr) return { ok: false, error: explainDbError(orgErr) };
  }
  revalidatePath("/", "layout");
  revalidatePath("/settings", "layout");
  revalidatePath("/platform");
  return { ok: true };
}

export async function approveSupportRequest(requestId: string) {
  return decideSupportRequest(requestId, true);
}

export async function rejectSupportRequest(requestId: string) {
  return decideSupportRequest(requestId, false);
}

// Принятие Договора обработки данных (AVV/DPA) — только админ-область.
// Фиксируем доказательство (когда, кто, с какого IP) для подотчётности DSGVO.
// Повторное принятие разрешено — просто перезаписываем.
export async function acceptAvv() {
  const session = await getSessionContext();
  if (!session || !isAdmin(session) || !session.organization) throw new ActionError("Forbidden");
  // Договор подписывает клиент своим аккаунтом: провайдер в сессии поддержки
  // принять AVV «за него» не может (финальный прогон 13.09).
  if (!session.membership) throw new ActionError("Forbidden");
  if (isPickScope(session)) throw new ActionError("allLocPickToEdit");

  const forwarded = (await headers()).get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0]!.trim() || null : null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({
      avv_accepted_at: new Date().toISOString(),
      avv_accepted_by: session.userId,
      avv_accepted_ip: ip,
    })
    // Договор принимает компания, не депо (128).
    .eq("id", session.company?.id ?? session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings", "layout");
}

// Название компании (13.09): только из головной организации — у депо своё
// имя на странице депо, а имя компании стоит в актах и письмах.
export async function setOrgName(name: string) {
  const session = await requireOrgEdit();
  if (!session.membership) throw new ActionError("Forbidden");
  if (session.organization.parent_id !== null) throw new ActionError("Forbidden");
  const value = name.trim().slice(0, 120);
  if (!value) throw new ActionError("error");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ name: value })
    .eq("id", session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

// Часовой пояс компании — право «Настройки компании». Принимаем только из списка европейских.
export async function setOrgTimezone(timezone: string) {
  const session = await requireOrgEdit();
  if (!EUROPE_TIMEZONES.some((z) => z.value === timezone)) throw new ActionError("error");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ timezone })
    .eq("id", session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

// Какие дни списываются из отпуска (134) — право «Настройки компании».
export async function setOrgVacationWeek(week: string) {
  const session = await requireOrgEdit();
  if (week !== "mon_fri" && week !== "mon_sat") throw new ActionError("error");
  const supabase = await createClient();
  // Настройка компании, а не локации: остаток у человека один, где бы он ни числился.
  const { data, error } = await supabase
    .from("organizations")
    .update({ vacation_week: week })
    .eq("id", session.company?.id ?? session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

/**
 * Правила Warenschaden (267): степень вины обязательна при доле водителя и через сколько
 * дней ожидаемое требование закрывается «ohne Folgen». Настройка компании — только в
 * головной организации (п. 7 прогулки): крон и действия читают её у головной для всех депо,
 * и значение в депо выглядело бы применённым, не действуя.
 */
export async function setWarenschadenRules(input: { faultRequired: boolean; expectDays: number }) {
  const session = await requireOrgEdit();
  if (session.company && session.company.id !== session.organization.id) throw new ActionError("head_only");
  if (typeof input?.faultRequired !== "boolean") throw new ActionError("invalid_payload");
  const days = input.expectDays;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 7 || days > 365) {
    throw new ActionError("invalid_payload");
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ warenschaden_fault_required: input.faultRequired, warenschaden_expect_days: days })
    .eq("id", session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings", "layout");
  revalidatePath("/warenschaden", "layout");
}

// Периодичность обходов (месяцы) — право «Настройки компании».
export async function setInspectionInterval(months: number) {
  const session = await requireOrgEdit();
  const value = Math.max(1, Math.round(months));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ inspection_interval_months: value })
    .eq("id", session.organization.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings", "layout");
  revalidatePath("/reminders");
  revalidatePath("/inspection");
}
