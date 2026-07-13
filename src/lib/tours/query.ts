// Активные туры организации — для селектов (форма авто, жалобы, сотрудник).
import { createClient } from "@/lib/supabase/server";
import type { Tour } from "@/types/database";

export async function getOrgTours(orgId: string): Promise<Tour[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("tours")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .order("tour_number");
  return (data as Tour[]) ?? [];
}
