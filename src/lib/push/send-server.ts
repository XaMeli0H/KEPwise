// src/lib/push/send-server.ts — одна доставка push на два канала: web-push
// (браузер, 203) и APNs (приложение iOS, 262). Правила «кому» решает вызывающий
// (чат — `notifyChatMessage`, напоминания — `sendPushToUsers`); здесь — только
// доставка и что делать с подпиской по ответу:
//  * web: только адреса push-сервисов; 404/410 — удалить, прочий отказ — `failure_count+1`;
//  * apns: вердикт `classifyApnsResponse`. `provider` (ключ, лимит, сеть, 5xx) —
//    только лог: подписка ни при чём, а ночная уборка иначе стёрла бы всех;
//    `BadDeviceToken` на production — один повтор на sandbox (сборка из Xcode).
// Канал без ключей выключен тихо (одна строка в лог на процесс). Токены в лог не пишем.
import "server-only";
import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/admin";
import { isDeadSubscription, isPushServiceEndpoint } from "@/lib/chat/push-rules";
import { vapidConfig, type VapidConfig } from "./vapid-server";
import { apnsConfig, sendApns } from "./apns-server";
import { buildApnsBody, classifyApnsResponse, isApnsToken, type ApnsEnv } from "./apns-rules";

export type PushPayload = { title: string; body: string; tag: string; url: string; companyId: string | null };

export type SubRow = {
  id: string;
  user_id: string;
  kind: "web" | "apns";
  endpoint: string | null;
  p256dh: string | null;
  auth: string | null;
  device_token: string | null;
  token_env: ApnsEnv | null;
  failure_count: number;
};

export const SUB_COLUMNS = "id, user_id, kind, endpoint, p256dh, auth, device_token, token_env, failure_count";

export type DeliverOptions = { topic: string; urgency: "normal" | "high"; ttlSeconds: number; priority: 5 | 10 };

const SEND_TIMEOUT_MS = 10_000;
/** Напоминание о сроке актуально сутки: телефон без сети получит его в тот же день. */
const REMINDER_TTL_S = 24 * 60 * 60;
const MAX_ROWS = 1000;

/** Какие каналы сейчас настроены. Нет ни одного — слать некуда. */
export function pushChannels(): { vapid: VapidConfig | null; apns: boolean } {
  return { vapid: vapidConfig(), apns: apnsConfig() !== null };
}

/** Подписка, по которой при текущих ключах можно что-то отправить. */
export function isDeliverable(s: SubRow, ch: { vapid: VapidConfig | null; apns: boolean }): boolean {
  if (s.kind === "apns") return ch.apns && isApnsToken(s.device_token);
  // Второй замок к push_endpoint_allowed: по чужому адресу сервер запрос не шлёт.
  return ch.vapid !== null && isPushServiceEndpoint(s.endpoint);
}

/**
 * Разослать готовые подписки. Возвращает тех, кому хоть одно устройство
 * приняло. Записи о результатах (успех, отказ, удаление) — здесь же.
 */
export async function deliverPush(
  subs: SubRow[],
  payloadFor: (userId: string) => PushPayload,
  opts: DeliverOptions,
): Promise<Set<string>> {
  const delivered = new Set<string>();
  const ch = pushChannels();
  const web = ch.vapid ? subs.filter((s) => s.kind !== "apns" && isPushServiceEndpoint(s.endpoint)) : [];
  const apnsRows = ch.apns ? subs.filter((s) => s.kind === "apns") : [];
  if (!web.length && !apnsRows.length) return delivered;

  const admin = createAdminClient();
  const payloads = new Map<string, PushPayload>();
  const payloadOf = (userId: string) => {
    let p = payloads.get(userId);
    if (!p) payloads.set(userId, (p = payloadFor(userId)));
    return p;
  };

  const dead: string[] = [];
  const ok: string[] = [];
  const failed: SubRow[] = [];
  const toSandbox: string[] = [];

  // Испорченный токен Apple не спрашиваем: такой строке не выжить.
  const apnsLive = apnsRows.filter((s) => {
    if (isApnsToken(s.device_token)) return true;
    dead.push(s.id);
    return false;
  });

  // Значок — один раз на человека с iPhone. Не узнали — шлём без значка.
  const badges = new Map<string, number | null>();
  await Promise.all(
    [...new Set(apnsLive.map((s) => s.user_id))].map(async (userId) => {
      try {
        const { data, error } = await admin.rpc("chat_unread_badge_for", { p_user: userId });
        if (error) console.error("[push] badge failed:", error.message);
        badges.set(userId, !error && typeof data === "number" ? data : null);
      } catch (e) {
        console.error("[push] badge failed:", e instanceof Error ? e.message : e);
        badges.set(userId, null);
      }
    }),
  );

  const sendWeb = async (s: SubRow) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint!, keys: { p256dh: s.p256dh ?? "", auth: s.auth ?? "" } },
        JSON.stringify(payloadOf(s.user_id)),
        { vapidDetails: ch.vapid!, TTL: opts.ttlSeconds, urgency: opts.urgency, topic: opts.topic, timeout: SEND_TIMEOUT_MS },
      );
      ok.push(s.id);
      delivered.add(s.user_id);
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode ?? null;
      if (isDeadSubscription(status)) dead.push(s.id);
      else {
        failed.push(s);
        console.error("[push] send failed:", status ?? (e instanceof Error ? e.message : e));
      }
    }
  };

  const sendIos = async (s: SubRow) => {
    const payload = payloadOf(s.user_id);
    const body = buildApnsBody(payload, badges.get(s.user_id) ?? null);
    const apnsOpts = { collapseId: payload.tag, priority: opts.priority, ttlSeconds: opts.ttlSeconds };
    const env: ApnsEnv = s.token_env ?? "production";
    let r = await sendApns(s.device_token!, env, body, apnsOpts);
    let verdict = classifyApnsResponse(r.status, r.reason, env);
    if (verdict === "retry-sandbox") {
      r = await sendApns(s.device_token!, "sandbox", body, apnsOpts);
      verdict = classifyApnsResponse(r.status, r.reason, "sandbox");
      if (verdict === "ok") {
        toSandbox.push(s.id);
        delivered.add(s.user_id);
        return;
      }
      // Остальное решает общий разбор: стираем только `dead` (отказ на обоих),
      // сеть или ключ на втором шаге — лог, прочий отказ — `failure_count+1`.
    }
    switch (verdict) {
      case "ok":
        ok.push(s.id);
        delivered.add(s.user_id);
        return;
      case "dead":
        dead.push(s.id);
        return;
      case "provider":
        console.error("[push] apns provider error:", r.status ?? "network", r.reason ?? "");
        return;
      default:
        failed.push(s);
        console.error("[push] apns send failed:", r.status, r.reason ?? "");
    }
  };

  await Promise.all([...web.map(sendWeb), ...apnsLive.map(sendIos)]);

  const now = new Date().toISOString();
  const writes: PromiseLike<unknown>[] = [];
  if (dead.length) writes.push(admin.from("push_subscriptions").delete().in("id", dead).select("id"));
  if (ok.length) writes.push(admin.from("push_subscriptions").update({ last_success_at: now, failure_count: 0 }).in("id", ok));
  for (const id of toSandbox) {
    writes.push(
      admin.from("push_subscriptions").update({ token_env: "sandbox", last_success_at: now, failure_count: 0 }).eq("id", id),
    );
  }
  for (const s of failed) writes.push(admin.from("push_subscriptions").update({ failure_count: s.failure_count + 1 }).eq("id", s.id));
  await Promise.all(writes);
  return delivered;
}

/**
 * Разослать push пользователям (напоминания). Возвращает тех, кому хоть одно
 * устройство приняло. Нет ни ключей VAPID, ни APNs, или подписок — пустое множество, без ошибки.
 */
export async function sendPushToUsers(
  userIds: readonly string[],
  payloadFor: (userId: string) => PushPayload,
  opts: { topic: string; urgency?: "normal" | "high" },
): Promise<Set<string>> {
  const ch = pushChannels();
  if ((!ch.vapid && !ch.apns) || userIds.length === 0) return new Set();
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("push_subscriptions")
    .select(SUB_COLUMNS)
    .in("user_id", [...new Set(userIds)])
    .limit(MAX_ROWS);
  if (error) throw new Error(`push_subscriptions: ${error.message}`);
  return deliverPush((data ?? []) as SubRow[], payloadFor, {
    topic: opts.topic,
    urgency: opts.urgency ?? "normal",
    ttlSeconds: REMINDER_TTL_S,
    priority: 5,
  });
}
