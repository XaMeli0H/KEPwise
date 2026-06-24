// src/lib/responsibilities/query.ts
import { createClient } from "@/lib/supabase/server";
import type { OrgResponsibility } from "@/types/database";

export async function getResponsibilities(orgId: string): Promise<OrgResponsibility[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("org_responsibilities")
    .select("*")
    .eq("organization_id", orgId);
  return (data as OrgResponsibility[]) ?? [];
}
