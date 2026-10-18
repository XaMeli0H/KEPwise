// src/lib/vehicle-tasks/assignees.ts
// Кому уходит задача по машине, если исполнителя не выбрали (271, цель 5, Р.7):
// снимок ответственных за автопарк на момент создания — те, кто активен и видит
// автопарк (тот же фильтр, что у колокольчика). Никого — без исполнителя: владельцу
// задача не назначается (П.3), колокольчик и так покажет её по разделу.
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveResponsibles } from "@/lib/responsibilities/resolve";
import { responsibleCanRead, type RoutingMember } from "@/lib/reminders/query";
import type { OrgResponsibility } from "@/types/database";

/** member_id исполнителей по слотам (0–2, без повторов). */
export async function fleetTaskAssignees(supabase: SupabaseClient, orgId: string): Promise<string[]> {
  const { data: rows } = await supabase
    .from("org_responsibilities")
    .select("category, member_id, slot")
    .eq("organization_id", orgId)
    .eq("category", "fleet");
  const resp = (rows ?? []) as Pick<OrgResponsibility, "category" | "member_id" | "slot">[];
  if (resp.length === 0) return [];
  const { data: ms } = await supabase
    .from("organization_members")
    .select("id, is_owner, is_active, module_access")
    .eq("organization_id", orgId)
    .in(
      "id",
      resp.map((r) => r.member_id),
    );
  const members = ((ms ?? []) as RoutingMember[]).map((m) => ({ ...m, is_active: m.is_active !== false }));
  return resolveResponsibles("fleet", resp, members, (m) => responsibleCanRead(m, "fleet"), []).slice(0, 2);
}
