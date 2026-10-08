// Люди связанных фирм, которых «Команда» может добавить кликом вместо ввода почты
// (спек § «Доступ и переключение»). Серверное чтение; гард «Команда» — у вызывающего
// (`linkedTeamCandidates` / `addLinkedTeamMember`), здесь только границы данных.
//
// Сервисный ключ нужен потому, что RLS не показывает члену одной фирмы членов соседней.
// Границы чтения:
//   • какие фирмы связаны — функцией базы клиентом СЕССИИ (`linked_company_ids` отвечает
//     только члену фирмы и только по АКТИВНОЙ связке: разорванная и предложенная не отдаются);
//   • организации и членства — только этих фирм и их локаций;
//   • наружу — id аккаунта, имя профиля и название фирмы. Почты, телефоны, права, id
//     членств и организаций чужой фирмы не читаются вовсе (`select("id, full_name")`).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { SessionContext } from "@/types/database";
import { companyOrgIdsServer } from "./company-orgs-server";
import { isUuid } from "./transfer-paths";

export type LinkedTeamCandidate = { userId: string; name: string; companyName: string };

/** Имена профилей читаем пачками: длинный список uuid в `in(...)` упирается в длину URL. */
const CHUNK = 100;

export async function loadLinkedTeamCandidates(
  session: Pick<SessionContext, "company" | "organization">,
  db: Awaited<ReturnType<typeof createClient>>,
): Promise<LinkedTeamCandidate[]> {
  const companyId = session.company?.id ?? session.organization?.id;
  if (!companyId) throw new Error("linked_team: no company in session");
  const { data: linked, error: linkedError } = await db.rpc("linked_company_ids", { p_company: companyId });
  if (linkedError) throw new Error(`linked_team: ${linkedError.message}`);
  const linkedIds = [...new Set(((linked ?? []) as string[]).filter(isUuid))];
  if (linkedIds.length === 0) return [];

  const admin = createAdminClient();
  const list = linkedIds.join(",");
  const { data: orgs, error: orgsError } = await admin
    .from("organizations")
    .select("id, name, parent_id")
    .or(`id.in.(${list}),parent_id.in.(${list})`);
  if (orgsError) throw new Error(`linked_team: ${orgsError.message}`);
  const orgRows = (orgs ?? []) as { id: string; name: string; parent_id: string | null }[];
  const headName = new Map(orgRows.filter((o) => linkedIds.includes(o.id)).map((o) => [o.id, o.name]));
  // Организация → головная связанная фирма; в запрос не попадает ничего вне этих фирм.
  const headOf = new Map<string, string>();
  for (const o of orgRows) {
    const head = o.parent_id ?? o.id;
    if (linkedIds.includes(head)) headOf.set(o.id, head);
  }
  const orgIds = [...headOf.keys()];
  if (orgIds.length === 0) return [];

  // Наша команда — вся фирма целиком (головная и ВСЕ локации), а не только локации,
  // видимые вызывающему: человек в чужой для него локации тоже «уже в команде».
  const ownOrgIds = await companyOrgIdsServer(companyId);
  const [theirs, ours, platform] = await Promise.all([
    readAll<{ user_id: string; organization_id: string }>((a, b) =>
      admin
        .from("organization_members")
        .select("user_id, organization_id")
        .in("organization_id", orgIds)
        .eq("is_active", true)
        .order("id")
        .range(a, b),
    ),
    // Уже в нашей команде — любым членством, в том числе выключенным: его вернёт
    // «Включить» в списке, а не повторное добавление.
    readAll<{ user_id: string }>((a, b) =>
      admin.from("organization_members").select("user_id").in("organization_id", ownOrgIds).order("id").range(a, b),
    ),
    readAll<{ user_id: string }>((a, b) => admin.from("platform_admins").select("user_id").order("user_id").range(a, b)),
  ]);
  for (const r of [theirs, ours, platform]) if (r.error) throw new Error(`linked_team: ${r.error.message}`);

  const skip = new Set([...ours.data, ...platform.data].map((r) => r.user_id));
  // Человек в двух связанных фирмах — одна строка, под первой по названию.
  const companyOfUser = new Map<string, string>();
  for (const m of theirs.data) {
    if (skip.has(m.user_id)) continue;
    const name = headName.get(headOf.get(m.organization_id) ?? "") ?? "";
    const prev = companyOfUser.get(m.user_id);
    if (prev === undefined || name.localeCompare(prev) < 0) companyOfUser.set(m.user_id, name);
  }
  const userIds = [...companyOfUser.keys()];
  if (userIds.length === 0) return [];

  const names = new Map<string, string>();
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const { data, error } = await admin.from("profiles").select("id, full_name").in("id", userIds.slice(i, i + CHUNK));
    if (error) throw new Error(`linked_team: ${error.message}`);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) names.set(p.id, p.full_name?.trim() ?? "");
  }
  return userIds
    .map((userId) => ({ userId, name: names.get(userId) || "—", companyName: companyOfUser.get(userId) ?? "" }))
    .sort((a, b) => a.companyName.localeCompare(b.companyName) || a.name.localeCompare(b.name));
}
