// src/lib/ai/usage-server.ts
import { createClient } from "@/lib/supabase/server";
import { usageStatus, type UsageStatus } from "./usage";

// Period key is the first day of the UTC month. Good enough for a monthly AI
// quota; if per-org local-month accuracy ever matters, derive from the org locale.
function currentPeriodMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`; // e.g. "2026-06-01"
}

export async function getUsageStatus(
  organizationId: string,
): Promise<{ count: number; status: UsageStatus }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_usage")
    .select("conversation_count")
    .eq("organization_id", organizationId)
    .eq("period_month", currentPeriodMonth())
    .maybeSingle();

  // Fail closed: surface DB errors instead of silently reporting "ok", which
  // would let the AI gate open when usage can't actually be read.
  if (error) {
    throw new Error(`ai_usage read failed: ${error.message}`);
  }

  const count = data?.conversation_count ?? 0;
  return { count, status: usageStatus(count) };
}
