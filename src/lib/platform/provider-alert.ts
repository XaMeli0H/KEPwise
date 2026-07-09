// Авто-обращение в поддержку при недоступности ИИ-провайдера (лимит расходов
// ключа Anthropic). Клиент видит нейтральное «ИИ временно недоступен» —
// а платформенному админу падает «проблема» во входящие /platform (бейдж).
// Дедупликация: не плодим обращения, пока висит необработанное за сутки.
import { createAdminClient } from "@/lib/supabase/admin";

const MARKER = "[AUTO] Anthropic-ключ:";

export async function notifyProviderLimit(orgId: string, where: string): Promise<void> {
  try {
    const admin = createAdminClient();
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
      message:
        `${MARKER} лимит расходов исчерпан — ИИ недоступен (${where}). ` +
        "Поднять лимит: console.anthropic.com → Settings → Limits.",
    });
  } catch (e) {
    // уведомление не должно ломать основной запрос
    console.error("[provider-alert] failed:", e);
  }
}
