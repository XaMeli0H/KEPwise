// src/lib/personnel/company-legal-name-server.ts — юридическое имя работодателя.
//
// Для Personalfragebogen работодатель — головная компания (корень parent_id),
// а не депо: договор заключает юрлицо. Имя берём ТОЛЬКО из реестра
// Marktzugang (`ma_company_profiles.legal_name`, 209) — рабочее имя
// организации («GLS Pilot», «Depot Köln») в бумагу для Lohnbüro не идёт
// никогда: неверный работодатель хуже пустой графы (спек 01.10).
//
// Служебным ключом и только после гарда вызывающего: таблицу профиля открывает
// право Marktzugang, а кадровику без него имя всё равно нужно.
import type { SupabaseClient } from "@supabase/supabase-js";

type Db = Pick<SupabaseClient, "from">;

export type OrgChainRow = {
  id: string;
  parent_id: string | null;
  timezone: string;
  vacation_week: string;
  federal_state: string | null;
};

/** Сколько уровней вверх идём, прежде чем признать цепочку битой. */
const MAX_DEPTH = 8;

/**
 * Организация и её предки до корня: `[org, …, root]`. Ошибка запроса — исключение:
 * «не нашли корень» молча превратилось бы в пустую графу Firma.
 */
export async function orgChain(db: Db, orgId: string): Promise<OrgChainRow[]> {
  const chain: OrgChainRow[] = [];
  let id: string | null = orgId;
  for (let i = 0; id && i < MAX_DEPTH; i++) {
    const res = await db
      .from("organizations")
      .select("id, parent_id, timezone, vacation_week, federal_state")
      .eq("id", id)
      .maybeSingle();
    if (res.error) throw new Error(`org chain: ${res.error.message}`);
    const row = res.data as OrgChainRow | null;
    if (!row) break;
    chain.push(row);
    id = row.parent_id;
  }
  if (!chain.length) throw new Error("org chain: organization not found");
  return chain;
}

/** legal_name головной компании; "" — профиль не заведён или имя не вписано. */
export async function companyLegalName(db: Db, rootOrgId: string): Promise<string> {
  const { data, error } = await db
    .from("ma_company_profiles")
    .select("legal_name")
    .eq("organization_id", rootOrgId)
    .maybeSingle();
  if (error) throw new Error(`legal name: ${error.message}`);
  return ((data as { legal_name?: string | null } | null)?.legal_name ?? "").trim();
}

/** Короткий путь для карточки: от организации до имени головной компании. */
export async function legalNameForOrg(db: Db, orgId: string): Promise<string> {
  const chain = await orgChain(db, orgId);
  return companyLegalName(db, chain[chain.length - 1].id);
}
