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
  /** false — участник отключён (только при `includeInactive`). */
  isActive: boolean;
}

/**
 * `includeInactive` — и отключённых тоже: экрану «Ответственные» (271, Р.2), чтобы
 * слот с отключённым человеком не выглядел пустым. Остальным — только активные.
 */
export async function getMembers(
  orgId: string,
  opts: { includeInactive?: boolean } = {},
): Promise<MemberInfo[]> {
  const supabase = await createClient();
  let query = supabase
    .from("organization_members")
    .select("id, user_id, is_owner, module_access, is_active")
    .eq("organization_id", orgId);
  if (!opts.includeInactive) query = query.eq("is_active", true);
  const { data: members } = await query;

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
      isActive: m.is_active !== false,
    }))
    .sort((a, b) => (a.fullName || a.userId).localeCompare(b.fullName || b.userId));
}
