// src/lib/members/query.ts
// Активные члены организации с их именами (из profiles). Нужен для дропдауна
// ответственных (A1) и назначения задач на авто (B1). profiles читаются по
// политике "co-member profiles" (миграция 023).
import { createClient } from "@/lib/supabase/server";

export interface MemberInfo {
  /** organization_members.id — стабильный, org-scoped идентификатор члена. */
  id: string;
  userId: string;
  isOwner: boolean;
  fullName: string;
  /**
   * Права по модулям. Нужны экрану «Ответственные»: назначить можно кого угодно,
   * но человек без права на область её данных не видит — и напоминания уходят
   * владельцу, а не ему (см. visibleReminders).
   */
  moduleAccess: Record<string, string> | null;
}

export async function getMembers(orgId: string): Promise<MemberInfo[]> {
  const supabase = await createClient();
  const { data: members } = await supabase
    .from("organization_members")
    .select("id, user_id, is_owner, module_access")
    .eq("organization_id", orgId)
    .eq("is_active", true);

  const rows = members ?? [];
  const ids = rows.map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from("profiles").select("id, full_name").in("id", ids)
    : { data: [] as { id: string; full_name: string }[] };

  const nameById = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));

  return rows
    .map((m) => ({
      id: m.id as string,
      userId: m.user_id as string,
      isOwner: Boolean(m.is_owner),
      fullName: (nameById.get(m.user_id) as string) || "",
      moduleAccess: (m.module_access as Record<string, string> | null) ?? null,
    }))
    .sort((a, b) => (a.fullName || a.userId).localeCompare(b.fullName || b.userId));
}
