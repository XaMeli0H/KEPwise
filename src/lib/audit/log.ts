// src/lib/audit/log.ts
import { createClient } from "@/lib/supabase/server";
import { buildAuditEvent, type AuditEventInput } from "./event";

export async function recordAuditEvent(input: AuditEventInput): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("audit_log")
    .insert(buildAuditEvent(input));
  if (error) {
    throw new Error(`audit_log insert failed: ${error.message}`);
  }
}
