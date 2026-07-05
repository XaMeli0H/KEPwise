// src/lib/ai/usage-server.ts
import { createClient } from "@/lib/supabase/server";
import {
  AI_MONTHLY_LIMIT_DEFAULT,
  usageStatus,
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
  status: UsageStatus;
}

export async function getUsageStatus(
  organizationId: string,
): Promise<OrgAiUsage> {
  const supabase = await createClient();
  const [usageRes, orgRes] = await Promise.all([
    supabase
      .from("ai_usage")
      .select("conversation_count")
      .eq("organization_id", organizationId)
      .eq("period_month", currentPeriodMonth())
      .maybeSingle(),
    supabase
      .from("organizations")
      .select("ai_monthly_limit")
      .eq("id", organizationId)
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
  const limit = orgRes.data?.ai_monthly_limit ?? AI_MONTHLY_LIMIT_DEFAULT;
  return { count, limit, status: usageStatus(count, limit) };
}
