// Ежедневный проход по подпискам: продвигает статус ПО ДАТЕ (trialing/active → read_only).
// Идемпотентен, per-org try/catch (сбой одной орг не рушит батч). Пишет append-only
// subscription_events (source='cron'). ВАЖНО: active БЕЗ current_period_end (бессрочный) —
// не трогаем; истёкший оплаченный период уводим в read_only (только чтение).
import { createAdminClient } from "@/lib/supabase/admin";
import { setSubscriptionState } from "@/lib/billing/mutate-server";

export interface SweepResult {
  toReadOnly: number;
  errors: number;
}

export async function sweepSubscriptions(now: Date = new Date()): Promise<SweepResult> {
  const admin = createAdminClient();
  const nowIso = now.toISOString();
  const result: SweepResult = { toReadOnly: 0, errors: 0 };

  // Истёкший триал → read_only.
  const { data: expiredTrials, error: trialsError } = await admin
    .from("subscriptions")
    .select("organization_id")
    .eq("status", "trialing")
    .not("trial_ends_at", "is", null)
    .lte("trial_ends_at", nowIso);

  // Истёкший оплаченный период (active с заданной датой) → read_only.
  const { data: expiredActive, error: activeError } = await admin
    .from("subscriptions")
    .select("organization_id")
    .eq("status", "active")
    .not("current_period_end", "is", null)
    .lte("current_period_end", nowIso);

  // Провал чтения нельзя отдавать как «просроченных нет»: прогон выглядел зелёным, а
  // подписки не продвигались (класс случая 065, 17.11.2026). Исключение ловит `guarded`
  // в роуте — здоровье крона краснеет.
  if (trialsError) throw new Error(`subscriptions sweep (trials) read failed: ${trialsError.message}`);
  if (activeError) throw new Error(`subscriptions sweep (active) read failed: ${activeError.message}`);

  const orgIds = [...(expiredTrials ?? []), ...(expiredActive ?? [])].map(
    (r) => r.organization_id as string,
  );

  for (const orgId of orgIds) {
    try {
      await setSubscriptionState(
        orgId,
        { status: "read_only", read_only_since: nowIso },
        { source: "cron", eventType: "read_only_entered" },
      );
      result.toReadOnly++;
    } catch (e) {
      result.errors++;
      console.error("[billing/sweep] → read_only failed:", orgId, e);
    }
  }

  return result;
}
