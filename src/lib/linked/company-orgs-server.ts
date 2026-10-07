// Организации фирмы (головная и все её локации) — служебным ключом по id фирмы,
// который сервер берёт из сессии (`session.company.id`), а не из запроса.
//
// Почему не клиентом сессии: RLS организаций (128) показывает члену одной локации
// только головную и его собственные локации. Передаче же нужна фирма целиком:
//   • точка трекера машины после переезда по локациям остаётся под прежней
//     локацией до следующего синка точек (positions-sync.ts) — искать её только в
//     активной организации значит не найти трекер и пропустить проверку Telematic;
//   • файлы документов и вещей после переезда остаются под префиксом прежней
//     локации — без соседних локаций законный путь выглядел бы чужим.
// Это чтение таблицы, не вызов функции базы (решение F о RPC не затронуто).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isUuid } from "./transfer-paths";

/** Головная и её локации. Бросает, если не прочиталось: вызывающий решает, как закрыться. */
export async function companyOrgIdsServer(companyId: string): Promise<string[]> {
  if (!isUuid(companyId)) throw new Error("company_org_ids: bad company id");
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("id")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  if (error) throw new Error(`company_org_ids: ${error.message}`);
  const ids = [...new Set(((data ?? []) as { id: string }[]).map((o) => o.id))];
  if (!ids.includes(companyId)) throw new Error("company_org_ids: company not found");
  return ids;
}
