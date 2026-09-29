// src/lib/push/send-server.ts — общий отправитель push по пользователям
// (этап 6 Marktzugang). Правила «кому» решает вызывающий; здесь — доставка
// тем же порядком, что у чата: только адреса push-сервисов, мёртвая подписка
// (404/410) удаляется сразу, прочий отказ считается (`failure_count`).
import "server-only";
import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/admin";
import { isDeadSubscription, isPushServiceEndpoint } from "@/lib/chat/push-rules";
import { vapidConfig } from "./vapid-server";

export type PushPayload = { title: string; body: string; tag: string; url: string; companyId: string | null };

const SEND_TIMEOUT_MS = 10_000;
/** Напоминание о сроке актуально сутки: телефон без сети получит его в тот же день. */
const PUSH_TTL_S = 24 * 60 * 60;
const MAX_ROWS = 1000;

type SubRow = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; failure_count: number };

/**
 * Разослать push пользователям. Возвращает тех, кому хоть одно устройство
 * приняло. Нет ключей VAPID или подписок — пустое множество, без ошибки.
 */
export async function sendPushToUsers(
  userIds: readonly string[],
  payloadFor: (userId: string) => PushPayload,
  opts: { topic: string; urgency?: "normal" | "high" },
): Promise<Set<string>> {
  const delivered = new Set<string>();
  const vapid = vapidConfig();
  if (!vapid || userIds.length === 0) return delivered;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth, failure_count")
    .in("user_id", [...new Set(userIds)])
    .limit(MAX_ROWS);
  if (error) throw new Error(`push_subscriptions: ${error.message}`);
  const subs = ((data ?? []) as SubRow[]).filter((s) => isPushServiceEndpoint(s.endpoint));
  const dead: string[] = [];
  const ok: string[] = [];
  const failed: SubRow[] = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payloadFor(s.user_id)),
          { vapidDetails: vapid, TTL: PUSH_TTL_S, urgency: opts.urgency ?? "normal", topic: opts.topic, timeout: SEND_TIMEOUT_MS },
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
    }),
  );
  const writes: PromiseLike<unknown>[] = [];
  if (dead.length) writes.push(admin.from("push_subscriptions").delete().in("id", dead).select("id"));
  if (ok.length) {
    writes.push(admin.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), failure_count: 0 }).in("id", ok));
  }
  for (const s of failed) writes.push(admin.from("push_subscriptions").update({ failure_count: s.failure_count + 1 }).eq("id", s.id));
  await Promise.all(writes);
  return delivered;
}
