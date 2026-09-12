// src/lib/ai/usage-server.ts
import { createAdminClient } from "@/lib/supabase/admin";
import {
  AI_MONTHLY_LIMIT_DEFAULT,
  AI_TOKEN_LIMIT_DEFAULT,
  usageStatus,
  worstStatus,
  type UsageStatus,
} from "./usage";

// Period key is the first day of the UTC month. Good enough for a monthly AI
// quota; if per-org local-month accuracy ever matters, derive from the org locale.
function currentPeriodMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`; // e.g. "2026-06-01"
}

export interface OrgAiUsage {
  count: number;
  limit: number;
  tokens: number; // вход+выход за месяц
  tokenLimit: number;
  /** Худший из статусов по вызовам и по токенам. */
  status: UsageStatus;
}

export async function getUsageStatus(
  organizationId: string,
): Promise<OrgAiUsage> {
  // Квота одна на компанию (128): у депо читаем головную и её счётчик.
  // Сервисный клиент: это серверный гейт, а участник только депо строку
  // расхода головной по RLS не видит.
  const supabase = createAdminClient();
  const { data: org, error: parentErr } = await supabase
    .from("organizations")
    .select("parent_id")
    .eq("id", organizationId)
    .maybeSingle();
  if (parentErr) throw new Error(`organizations read failed: ${parentErr.message}`);
  const headId = (org?.parent_id as string | null) ?? organizationId;
  const [usageRes, orgRes] = await Promise.all([
    supabase
      .from("ai_usage")
      .select("conversation_count, input_tokens, output_tokens")
      .eq("organization_id", headId)
      .eq("period_month", currentPeriodMonth())
      .maybeSingle(),
    supabase
      .from("organizations")
      .select("ai_monthly_limit, ai_token_limit")
      .eq("id", headId)
      .maybeSingle(),
  ]);

  // Fail closed: surface DB errors instead of silently reporting "ok", which
  // would let the AI gate open when usage can't actually be read.
  if (usageRes.error) {
    throw new Error(`ai_usage read failed: ${usageRes.error.message}`);
  }
  if (orgRes.error) {
    throw new Error(`organizations read failed: ${orgRes.error.message}`);
  }

  const count = usageRes.data?.conversation_count ?? 0;
  const tokens =
    Number(usageRes.data?.input_tokens ?? 0) +
    Number(usageRes.data?.output_tokens ?? 0);
  const limit = orgRes.data?.ai_monthly_limit ?? AI_MONTHLY_LIMIT_DEFAULT;
  const tokenLimit = orgRes.data?.ai_token_limit ?? AI_TOKEN_LIMIT_DEFAULT;

  return {
    count,
    limit,
    tokens,
    tokenLimit,
    status: worstStatus(usageStatus(count, limit), usageStatus(tokens, tokenLimit)),
  };
}
