// Граница досье машины по правам в каждой локации (находка SG3, решение контроллера 15.09).
//
// canExportReports смотрит только членство АКТИВНОЙ локации, а session.depots — лишь
// список локаций, где человек состоит, без прав. Данные досье читаются сервисным ключом,
// поэтому «право в одной локации» не должно открывать машины соседней, где у человека
// только автопарк. Здесь — членства человека в его депо: владелец, админ или право
// «Отчёты» (то же правило, что membershipGrantsReports для активной локации).
//
// Вызывать только ПОСЛЕ гарда canExportReports и с сервисным клиентом: RLS
// organization_members обычному сотруднику чужие строки прав не отдаёт, а свои —
// не во всех локациях одинаково. Чтение ограничено user_id сессии.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionContext } from "@/types/database";
import { allowedReportOrgIds, membershipGrantsReports } from "./report-access";

type MemberRow = { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> | null };

export async function reportOrgIdsForUser(db: Pick<SupabaseClient, "from">, session: SessionContext): Promise<string[]> {
  // Провайдер-наблюдатель: граница — организация открытой сессии поддержки (или ничего).
  if (session.isPlatformAdmin && session.observerMode) return allowedReportOrgIds(session);
  if (!session.membership) return [];
  const depotIds = session.depots.map((d) => d.id);
  if (!depotIds.length) return [];

  const { data, error } = await db
    .from("organization_members")
    .select("organization_id, is_owner, module_access")
    .eq("user_id", session.userId)
    .eq("is_active", true)
    .in("organization_id", depotIds);
  // Fail-closed: без ответа базы границу не угадываем.
  if (error) throw new Error(`report org ids: ${error.message}`);

  const allowed = new Set(
    ((data ?? []) as MemberRow[]).filter((m) => membershipGrantsReports(m)).map((m) => m.organization_id),
  );
  return depotIds.filter((id) => allowed.has(id));
}
