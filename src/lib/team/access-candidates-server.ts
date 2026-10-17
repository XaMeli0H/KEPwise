// Серверное чтение кандидатов на доступ для «Команды и прав». Клиент сессии:
// RLS показывает только сотрудников локаций, где вызывающий состоит, — те же
// границы, что у `grantEmployeeAccess`. Таблица растёт (импорт на 60+ человек),
// поэтому страницами через `readAll`.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { SessionContext } from "@/types/database";
import { toAccessCandidates, type AccessCandidate, type AccessCandidateRow } from "./access-candidates";

export async function loadAccessCandidates(session: Pick<SessionContext, "depots">): Promise<AccessCandidate[]> {
  const depotIds = session.depots.map((d) => d.id);
  if (depotIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await readAll<AccessCandidateRow>((from, to) =>
    supabase
      .from("employees")
      .select("id, full_name, email, employee_code, organization_id, user_id, archived_at")
      .in("organization_id", depotIds)
      .is("user_id", null)
      .is("archived_at", null)
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`access_candidates: ${error.message}`);
  return toAccessCandidates(data, depotIds);
}
