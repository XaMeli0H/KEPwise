// src/lib/activity/sweep.ts — хранение статистики активности (спек 13.09):
// события 90 дней, присутствие — только текущее (строки старше 30 дней уходят).
//
// Прицеп к ночному /api/platform/subscriptions-sweep: на Vercel Hobby два
// крон-слота и оба заняты. Удаляем пачками, чтобы не держать таблицу под
// одним длинным DELETE; сервисный клиент — RLS пускает к удалению только
// платформу, а крон — не человек.

import { createAdminClient } from "@/lib/supabase/admin";

export const EVENTS_RETENTION_DAYS = 90;
export const PRESENCE_RETENTION_DAYS = 30;
/** Замеры скорости и здоровья (131) — 30 дней. */
export const SAMPLES_RETENTION_DAYS = 30;
// Список id уходит в URL запроса: локальный Kong режет ~8 КБ, Cloudflare перед
// Supabase Cloud — 16 КБ, то есть ~400 UUID. 100 за раз, до 300 пачек за ночь
// (30 000 строк) — с запасом к суточному приросту.
export const SWEEP_BATCH = 100;
const MAX_BATCHES = 300;

export function retentionCutoffs(now = new Date()): { events: string; presence: string; samples: string } {
  const day = 86_400_000;
  return {
    events: new Date(now.getTime() - EVENTS_RETENTION_DAYS * day).toISOString(),
    presence: new Date(now.getTime() - PRESENCE_RETENTION_DAYS * day).toISOString(),
    samples: new Date(now.getTime() - SAMPLES_RETENTION_DAYS * day).toISOString(),
  };
}

export interface ActivitySweepResult {
  events: number;
  presence: number;
  perf: number;
  health: number;
  pings: number;
  /** Журнал запросов ассистента (216): 90 дней — минимизация, ст. 5(1)(e) DSGVO. */
  aiQueries: number;
  /** Строки учёта ИИ старше 90 дней, отвязанные от человека. */
  aiUsageUnlinked: number;
  errors: string[];
}

export async function sweepActivity(now = new Date()): Promise<ActivitySweepResult> {
  const supabase = createAdminClient();
  const cut = retentionCutoffs(now);
  const result: ActivitySweepResult = { events: 0, presence: 0, perf: 0, health: 0, pings: 0, aiQueries: 0, aiUsageUnlinked: 0, errors: [] };

  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data: batch, error: selErr } = await supabase
      .from("usage_events")
      .select("id")
      .lt("created_at", cut.events)
      .order("created_at", { ascending: true })
      .limit(SWEEP_BATCH);
    if (selErr) { result.errors.push(selErr.message); break; }
    const ids = (batch ?? []).map((r) => r.id as string);
    if (!ids.length) break;
    // `.select("id")` ради счётчика: DELETE без него не отличает «удалил» от отказа.
    const { data: gone, error: delErr } = await supabase.from("usage_events").delete().in("id", ids).select("id");
    if (delErr) { result.errors.push(delErr.message); break; }
    result.events += gone?.length ?? 0;
    if (ids.length < SWEEP_BATCH) break;
  }

  const { data: stale, error: prErr } = await supabase
    .from("presence")
    .delete()
    .lt("last_seen_at", cut.presence)
    .select("user_id");
  if (prErr) result.errors.push(prErr.message);
  else result.presence = stale?.length ?? 0;

  // Замеры (131): таблицы небольшие, диапазон по дате без списка id.
  for (const table of ["perf_samples", "health_samples", "presence_samples"] as const) {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const tsCol = table === "presence_samples" ? "seen_at" : "created_at";
      const { data: batch, error: selErr } = await supabase.from(table).select("id").lt(tsCol, cut.samples).limit(SWEEP_BATCH);
      if (selErr) { result.errors.push(selErr.message); break; }
      const ids = (batch ?? []).map((r) => r.id as string | number);
      if (!ids.length) break;
      const { data: gone, error: delErr } = await supabase.from(table).delete().in("id", ids).select("id");
      if (delErr) { result.errors.push(delErr.message); break; }
      total += gone?.length ?? 0;
      if (ids.length < SWEEP_BATCH) break;
    }
    if (table === "perf_samples") result.perf = total;
    else if (table === "health_samples") result.health = total;
    else result.pings = total;
  }

  // Журнал запросов ассистента — тот же срок, что события (90 дней): «кто что
  // спрашивал» пригодно для контроля сотрудников (BetrVG §87), бессрочно не храним.
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data: batch, error: selErr } = await supabase
      .from("ai_query_log")
      .select("id")
      .lt("created_at", cut.events)
      .order("created_at", { ascending: true })
      .limit(SWEEP_BATCH);
    if (selErr) { result.errors.push(selErr.message); break; }
    const ids = (batch ?? []).map((r) => r.id as string);
    if (!ids.length) break;
    const { data: gone, error: delErr } = await supabase.from("ai_query_log").delete().in("id", ids).select("id");
    if (delErr) { result.errors.push(delErr.message); break; }
    result.aiQueries += gone?.length ?? 0;
    if (ids.length < SWEEP_BATCH) break;
  }

  // Учёт расхода ИИ (065) — тоже «кто и когда пользовался ИИ». Суммы фирмы нужны
  // кабинету дольше, поэтому строки не удаляем, а через 90 дней отвязываем от
  // человека (216, прогулка 02.10).
  const { data: unlinked, error: usageErr } = await supabase
    .from("ai_usage_events")
    .update({ user_id: null })
    .lt("created_at", cut.events)
    .not("user_id", "is", null)
    .select("id");
  if (usageErr) result.errors.push(usageErr.message);
  else result.aiUsageUnlinked = unlinked?.length ?? 0;

  return result;
}
