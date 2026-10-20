// Ночная уборка чата фирмы (202) — прицеп ночного крона
// (`/api/platform/subscriptions-sweep`; `pg_cron` в проекте нет).
//
//  1. Сообщения старше срока компании (`chat_retention_months`, по умолчанию
//     12 — решение владельца 28.09, В2) удаляются целиком: строки, вложения и
//     журнал действий переживает их (message_id → null) и уходит через
//     24 месяца (`chat_purge_events`); жалобы на сообщения (274) — тоже
//     через 24 месяца (`chat_purge_reports`).
//  2. Объекты бакета без строки вложения старше суток убираются: файлы только
//     что истёкших сообщений, брошенные загрузки («закрыл чат, не отправив») и
//     те, что не удалось убрать сразу при удалении сообщения. Одна дорога для
//     всех сирот — удалить объект в Storage можно только через API, не SQL.
//  3. Push-подписки без действующего членства и отказавшие 5 раз (203).
//
// Сбой сообщается счётчиком `errors` — его видит `cronTrailersOk`.
import { createAdminClient } from "@/lib/supabase/admin";
import { CHAT_BUCKET } from "./rules";

/**
 * Сироты — порциями по 1000 (по возрасту), пока не кончатся; потолок проходов
 * держит крон в рамках maxDuration. Не добрали — доберут следующей ночью.
 */
const MAX_ORPHAN_BATCHES = 50;

export async function sweepChat(now = new Date()): Promise<{
  messages: number;
  events: number;
  reports: number;
  filesRemoved: number;
  pushRemoved: number;
  errors: number;
}> {
  const admin = createAdminClient();
  const at = now.toISOString();
  let errors = 0;

  const { data: purged, error: purgeErr } = await admin.rpc("chat_purge_expired", { p_now: at });
  if (purgeErr) {
    console.error("[chat-sweep] purge failed:", purgeErr.message);
    errors += 1;
  }
  const counts = (purged ?? {}) as { messages?: number };

  // Журнал действий старше 24 месяцев (202): отдельной функцией — страж журнала
  // пропускает только её удаление.
  const { data: eventsPurged, error: eventsErr } = await admin.rpc("chat_purge_events", { p_now: at });
  if (eventsErr) {
    console.error("[chat-sweep] events purge failed:", eventsErr.message);
    errors += 1;
  }

  // Жалобы на сообщения старше 24 месяцев (274) — тот же срок и та же причина:
  // страж append-only пропускает только удаление этой функции.
  const { data: reportsPurged, error: reportsErr } = await admin.rpc("chat_purge_reports", { p_now: at });
  if (reportsErr) {
    console.error("[chat-sweep] reports purge failed:", reportsErr.message);
    errors += 1;
  }

  let filesRemoved = 0;
  for (let i = 0; i < MAX_ORPHAN_BATCHES; i++) {
    const { data, error } = await admin.rpc("chat_orphan_paths", { p_now: at });
    if (error) {
      console.error("[chat-sweep] orphans failed:", error.message);
      errors += 1;
      break;
    }
    const paths = ((data as unknown[] | null) ?? []).filter((p): p is string => typeof p === "string");
    if (!paths.length) break;
    const { error: rmErr } = await admin.storage.from(CHAT_BUCKET).remove(paths);
    if (rmErr) {
      console.error("[chat-sweep] remove failed:", rmErr.message);
      errors += 1;
      break;
    }
    filesRemoved += paths.length;
    if (paths.length < 1000) break;
  }

  return {
    messages: counts.messages ?? 0,
    events: typeof eventsPurged === "number" ? eventsPurged : 0,
    reports: typeof reportsPurged === "number" ? reportsPurged : 0,
    filesRemoved,
    pushRemoved: await sweepPushSubscriptions(admin).catch(() => {
      errors += 1;
      return 0;
    }),
    errors,
  };
}

/**
 * Push-подписки (203): людей без действующего членства нигде (уволен,
 * отключён) и отказавшие 5 раз подряд (`push_sweep`). Мёртвые по ответу
 * 404/410 рассылка убирает сразу, здесь — то, до чего рассылка не дошла.
 */
async function sweepPushSubscriptions(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  const { data, error } = await admin.rpc("push_sweep");
  if (error) {
    console.error("[chat-sweep] push sweep failed:", error.message);
    throw error;
  }
  return typeof data === "number" ? data : 0;
}
