// Серверное чтение кандидатов на доступ для «Команды и прав». Клиент сессии:
// RLS показывает только сотрудников локаций, где вызывающий состоит и где у него
// есть право их видеть, — те же границы, что у `grantEmployeeAccess`. Таблица
// растёт (импорт на 60+ человек), поэтому страницами через `readAll`.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import type { SessionContext } from "@/types/database";
import { toAccessCandidates, type AccessCandidate, type AccessCandidateRow } from "./access-candidates";

export type AccessCandidatesResult = {
  candidates: AccessCandidate[];
  /**
   * Сотрудники в компании есть, но вызывающему RLS не показывает ни одного (держатель
   * «Команды и прав» без права видеть людей). Экран говорит «нет права», а не «все
   * уже с доступом» — иначе он врёт.
   */
  noReadRight: boolean;
};

export async function loadAccessCandidates(session: Pick<SessionContext, "depots">): Promise<AccessCandidatesResult> {
  const depotIds = session.depots.map((d) => d.id);
  if (depotIds.length === 0) return { candidates: [], noReadRight: false };
  const supabase = await createClient();
  const [{ data, error }, visible] = await Promise.all([
    readAll<AccessCandidateRow>((from, to) =>
      supabase
        .from("employees")
        .select("id, full_name, email, employee_code, organization_id, user_id, archived_at")
        .in("organization_id", depotIds)
        .is("user_id", null)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
    supabase.from("employees").select("id").in("organization_id", depotIds).limit(1),
  ]);
  if (error) throw new Error(`access_candidates: ${error.message}`);
  if (visible.error) throw new Error(`access_candidates: ${visible.error.message}`);
  const candidates = toAccessCandidates(data, depotIds);
  if (candidates.length > 0 || (visible.data ?? []).length > 0) return { candidates, noReadRight: false };
  // Своими глазами не видно ни одной карточки. Есть ли они вообще — спрашиваем
  // сервисным клиентом только «есть ли хоть одна» (ни имён, ни полей наружу).
  try {
    const { data: existing, error: anyErr } = await createAdminClient()
      .from("employees")
      .select("id")
      .in("organization_id", depotIds)
      .limit(1);
    if (anyErr) throw new Error(anyErr.message);
    return { candidates, noReadRight: (existing ?? []).length > 0 };
  } catch (e) {
    console.error("[team/accessCandidates] existence check:", e instanceof Error ? e.message : String(e));
    return { candidates, noReadRight: false };
  }
}
