// Ежедневный проход по подпискам: продвигает машину состояний ПО ДАТЕ.
// Идемпотентен (WHERE по статусу+датам), per-org try/catch (сбой одной орг не рушит батч).
// ВАЖНО: 'active' НЕ трогаем — продление идёт через провайдера/вручную, чтобы не заблокировать
// оплатившего на сайте (fail-safe). Пишет append-only subscription_events (source='cron').
import { createAdminClient } from "@/lib/supabase/admin";
import { setSubscriptionState } from "@/lib/billing/mutate-server";
import { GRACE_DAYS } from "@/lib/billing/access";

export interface SweepResult {
  toPastDue: number;
  toReadOnly: number;
  errors: number;
}

export async function sweepSubscriptions(now: Date = new Date()): Promise<SweepResult> {
  const admin = createAdminClient();
  const nowIso = now.toISOString();
  const graceEndsIso = new Date(now.getTime() + GRACE_DAYS * 86_400_000).toISOString();
  const result: SweepResult = { toPastDue: 0, toReadOnly: 0, errors: 0 };

  // 1. Истёкший триал → past_due (+ старт грейса).
  const { data: expiredTrials } = await admin
    .from("subscriptions")
    .select("organization_id")
    .eq("status", "trialing")
    .not("trial_ends_at", "is", null)
    .lte("trial_ends_at", nowIso);
  for (const row of expiredTrials ?? []) {
    try {
      await setSubscriptionState(
        row.organization_id as string,
        { status: "past_due", grace_ends_at: graceEndsIso },
        { source: "cron", eventType: "grace_started" },
      );
      result.toPastDue++;
    } catch (e) {
      result.errors++;
      console.error("[billing/sweep] trial→past_due failed:", row.organization_id, e);
    }
  }

  // 2. Истёкший грейс → read_only.
  const { data: expiredGrace } = await admin
    .from("subscriptions")
    .select("organization_id")
    .eq("status", "past_due")
    .not("grace_ends_at", "is", null)
    .lte("grace_ends_at", nowIso);
  for (const row of expiredGrace ?? []) {
    try {
      await setSubscriptionState(
        row.organization_id as string,
        { status: "read_only", read_only_since: nowIso },
        { source: "cron", eventType: "read_only_entered" },
      );
      result.toReadOnly++;
    } catch (e) {
      result.errors++;
      console.error("[billing/sweep] past_due→read_only failed:", row.organization_id, e);
    }
  }

  // TODO: письма-напоминания (trial−3д, старт грейса, read-only) через sendEmail
  // (нужен owner-email lookup + дедуп) — отдельным шагом.
  return result;
}
