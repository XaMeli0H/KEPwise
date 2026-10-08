// src/lib/reports/firm-locations-server.ts — «у фирмы больше одной локации».
//
// Пометка «только эта локация» на листах «Численность» и «Использование машин»
// (решение владельца 6, 07.10) зависит от ФИРМЫ, а не от членств человека:
// `session.depots` — только его депо, и член одного депо или только головной видел бы
// «вся фирма» на листе, где цифры одной локации (ревью Task 9, раунд 1). Депо, где
// человек не состоит, RLS прячет — поэтому счёт сервисным ключом; звать только после
// гарда экрана или выгрузки. Наружу — один булев факт, ни одного id.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SessionContext } from "@/types/database";

export async function firmHasManyLocations(
  session: Pick<SessionContext, "organization" | "company" | "depots">,
): Promise<boolean> {
  const org = session.organization;
  if (!org) return false;
  // Депо — уже не единственная локация фирмы; два депо у человека — тоже ответ.
  if (org.parent_id || (session.depots?.length ?? 0) > 1) return true;
  const companyId = session.company?.id ?? org.id;
  const { count, error } = await createAdminClient()
    .from("organizations")
    .select("id", { count: "exact", head: true })
    .eq("parent_id", companyId);
  if (error) throw new Error(`firm locations: ${error.message}`);
  return (count ?? 0) > 0;
}
