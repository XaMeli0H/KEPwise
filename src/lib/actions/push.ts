"use server";

// Push-уведомления чата (203) — второй слой защиты для подписок устройства и
// выключателя по фирме. Подписка — свойство аккаунта и устройства, а не фирмы
// (решение в qa/decisions.md), поэтому гард — вошедший человек, а запись идёт
// функциями базы его же клиентом: база сама держит «только своё» (verified_uid).
//
// Биллинг-гейта здесь нет намеренно: включить или выключить уведомления на
// своём телефоне — личная настройка, не пользование сервисом; фирма в
// read_only по-прежнему читает чат (§ 10).
//
// Выход из аккаунта (Р14): id подписки ЭТОГО устройства лежит в cookie
// `PUSH_DEVICE_COOKIE`; `signOut` удаляет строку по нему — на общем планшете
// следующий вошедший не получит чужих уведомлений.
import { cookies, headers } from "next/headers";
import { assertNotDemo, getSessionContext, isDemoSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isPushServiceEndpoint, shortUserAgent } from "@/lib/chat/push-rules";
import { pushPublicKey } from "@/lib/push/vapid-server";
import { PUSH_DEVICE_COOKIE } from "@/lib/push/cookie";
import { apnsConfig } from "@/lib/push/apns-server";
import { isApnsToken, normalizeApnsToken } from "@/lib/push/apns-rules";
import { sendPushToUsers } from "@/lib/push/send-server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { ActionError } from "./action-error";

async function requireUser() {
  const session = await getSessionContext();
  if (!session) throw new ActionError("errSessionExpired");
  return session;
}

// Cookie трогаем, только когда значение и правда меняется: любой set/delete в
// server action заставляет Next перерисовать страницу и оболочку, а тихое
// обновление токена идёт на каждом запуске приложения.
async function rememberDevice(id: string | null) {
  const store = await cookies();
  const current = store.get(PUSH_DEVICE_COOKIE)?.value;
  if (!id) {
    if (current !== undefined) store.delete(PUSH_DEVICE_COOKIE);
    return;
  }
  if (current === id) return;
  store.set(PUSH_DEVICE_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 400,
  });
}

/** Сохранить подписку браузера за вошедшим (тот же endpoint у другого — переходит). */
export async function savePushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<{ ok: true }> {
  const session = await requireUser();
  // Публичное демо (212): аккаунт общий — подписка одного посетителя слала бы
  // ему уведомления о чате, который пишут другие. Push в демо выключен.
  assertNotDemo(session);
  // Сервер без ключей рассылать не сможет — не собираем мёртвые подписки.
  if (!pushPublicKey()) throw new ActionError("pushNotConfigured");
  if (
    typeof input?.endpoint !== "string" ||
    typeof input.p256dh !== "string" ||
    typeof input.auth !== "string"
  ) {
    throw new ActionError("errValueUnsupported");
  }
  // Только адрес push-сервиса браузера (база держит то же правило).
  if (!isPushServiceEndpoint(input.endpoint)) throw new ActionError("errValueUnsupported");
  const ua = shortUserAgent((await headers()).get("user-agent"));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("push_subscribe", {
    p_endpoint: input.endpoint,
    p_p256dh: input.p256dh,
    p_auth: input.auth,
    p_user_agent: ua,
  });
  if (error || !data) {
    if (error?.message?.includes("push_invalid") || error?.message?.includes("push_endpoint_invalid")) throw new ActionError("errValueUnsupported");
    throw new ActionError("error");
  }
  await rememberDevice(String(data));
  return { ok: true };
}

/** Сохранить токен APNs iOS-приложения за вошедшим (тот же токен у другого — переходит). */
export async function saveNativePushToken(rawToken: string): Promise<{ id: string }> {
  const session = await requireUser();
  assertNotDemo(session);
  if (!apnsConfig()) throw new ActionError("pushNotConfigured");
  const token = normalizeApnsToken(rawToken);
  if (!isApnsToken(token)) throw new ActionError("errValueUnsupported");
  const ua = shortUserAgent((await headers()).get("user-agent"));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("push_subscribe_apns", { p_token: token, p_user_agent: ua });
  if (error || !data) {
    if (error?.message?.includes("push_invalid")) throw new ActionError("errValueUnsupported");
    throw new ActionError("error");
  }
  await rememberDevice(String(data));
  return { id: String(data) };
}

/**
 * Токен устройства сменился (iOS выдаёт новый): обновить строку по id.
 * База вернёт null, если строки уже нет (убрана с другого экрана) — тогда
 * cookie устройства сбрасываем. В демо тихо ничего не делаем.
 */
export async function refreshNativePushToken(id: string, rawToken: string): Promise<{ id: string | null }> {
  const session = await requireUser();
  if (isDemoSession(session)) return { id: null };
  if (!apnsConfig()) throw new ActionError("pushNotConfigured");
  const token = normalizeApnsToken(rawToken);
  if (typeof id !== "string" || !isApnsToken(token)) throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("push_refresh_apns", { p_id: id, p_token: token });
  if (error) throw new ActionError("error");
  const next = data ? String(data) : null;
  await rememberDevice(next);
  return { id: next };
}

/** Выключить push на этом устройстве: браузер отдаёт свой endpoint. */
export async function removeThisDevicePush(endpoint: string): Promise<{ ok: true }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("push_unsubscribe", { p_endpoint: String(endpoint ?? "") });
  if (error) throw new ActionError("error");
  await rememberDevice(null);
  return { ok: true };
}

/** Убрать одно из своих устройств из списка в «Настройках». */
export async function removePushDevice(id: string): Promise<{ ok: true }> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("push_subscriptions").delete().eq("id", id).select("id");
  if (error) throw new ActionError("error");
  // Ноль строк — уже убрано (или не своё: RLS). Для человека итог один — устройства нет.
  void data;
  const store = await cookies();
  if (store.get(PUSH_DEVICE_COOKIE)?.value === id) store.delete(PUSH_DEVICE_COOKIE);
  return { ok: true };
}

/**
 * «Уведомления чата» одной фирмы вкл/выкл (`company_chat_reads.muted`) — на
 * все устройства человека. Выключатель живёт только в «Настройках» (решение
 * владельца 28.09), по строке на каждую фирму человека. Фирма — из СПИСКА ФИРМ
 * сессии (собран из собственных членств), не просто из формы; база ещё раз
 * сверяет участие (`chat_set_muted` → `chat_company_ids`).
 */
export async function setChatMuted(companyId: string, muted: boolean): Promise<{ muted: boolean }> {
  const session = await requireUser();
  if (typeof companyId !== "string" || !session.companies.some((c) => c.id === companyId)) {
    throw new ActionError("errNoRightsHere");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("chat_set_muted", { p_company: companyId, p_muted: Boolean(muted) });
  if (error) throw new ActionError(error.message?.includes("forbidden") ? "errNoRightsHere" : "error");
  return { muted: Boolean(muted) };
}

/**
 * Проверочное уведомление на СВОИ устройства (браузеры и приложение) — ничего
 * не пишет в чат, чужим не уходит. «Мне не приходят уведомления» проверяется
 * одним нажатием: дошло — дело в правилах чата (выключено, читает сейчас), не
 * дошло — в телефоне или подписке. Тап открывает этот же раздел «Настроек».
 */
export async function sendTestPush(): Promise<{ delivered: boolean }> {
  const session = await requireUser();
  assertNotDemo(session);
  if (!pushPublicKey() && !apnsConfig()) throw new ActionError("pushNotConfigured");
  const locale = resolveLocale(session.profile?.locale);
  const delivered = await sendPushToUsers(
    [session.userId],
    () => ({
      title: "KEPwise",
      body: t(locale, "pushTestBody"),
      tag: "push-test",
      url: "/settings/profile#push",
      companyId: null,
    }),
    { topic: "push-test", urgency: "high", priority: 10, ttlSeconds: 10 * 60 },
  );
  return { delivered: delivered.has(session.userId) };
}
