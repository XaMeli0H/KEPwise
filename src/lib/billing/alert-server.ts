// Алерт при сбое чтения подписки. Гейт биллинга fail-OPEN: если строку подписки
// не удалось прочитать, сессия продолжает работать с полным доступом (не блокируем
// платящего) — но платформе падает «проблема» во входящие /platform + аудит-событие.
// По образцу src/lib/platform/provider-alert.ts. Полностью fail-soft.
import { createAdminClient } from "@/lib/supabase/admin";

const MARKER = "[AUTO] Подписка:";

export async function notifyBillingReadError(orgId: string, detail: string): Promise<void> {
  try {
    const admin = createAdminClient();

    // Аудит-событие (append-only).
    await admin.from("subscription_events").insert({
      organization_id: orgId,
      event_type: "billing_read_error",
      source: "system",
      metadata: { detail },
    });

    // Дедуп: не плодим обращения, пока висит необработанное за сутки.
    const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: existing } = await admin
      .from("feedback_messages")
      .select("id")
      .eq("organization_id", orgId)
      .eq("handled", false)
      .like("message", `${MARKER}%`)
      .gte("created_at", dayAgo)
      .limit(1);
    if (existing?.length) return;

    await admin.from("feedback_messages").insert({
      organization_id: orgId,
      user_id: null,
      kind: "problem",
      message: `${MARKER} не удалось прочитать состояние подписки — доступ временно открыт (fail-open). ${detail}`,
    });
  } catch (e) {
    // алерт не должен ломать сессию
    console.error("[billing-alert] failed:", e);
  }
}
