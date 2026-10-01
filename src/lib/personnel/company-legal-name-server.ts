// src/lib/personnel/company-legal-name-server.ts — юридическое имя работодателя.
//
// Для Personalfragebogen работодатель — головная компания (корень parent_id),
// а не депо: договор заключает юрлицо. Имя берём ТОЛЬКО из реестра
// Marktzugang (`ma_company_profiles.legal_name`, 209) — рабочее имя
// организации («GLS Pilot», «Depot Köln») в бумагу для Lohnbüro не идёт
// никогда: неверный работодатель хуже пустой графы (спек 01.10).
//
// Один путь чтения для карточки и PDF: головную компанию знает сессия
// (`session.company`, иначе parent_id организации), поэтому имя — ОДИН запрос,
// без подъёма по цепочке организаций ступеньками.
//
// Служебным ключом и только после гарда вызывающего: таблицу профиля открывает
// право Marktzugang, а кадровику без него имя всё равно нужно.
import type { SupabaseClient } from "@supabase/supabase-js";
import { companyIdOf } from "@/lib/auth/active-org";

type Db = Pick<SupabaseClient, "from">;

/** Головная компания сессии: та, что прочитала сессия, иначе parent_id организации. */
export function employerCompanyId(session: {
  company?: { id: string } | null;
  organization: { id: string; parent_id: string | null };
}): string {
  return session.company?.id ?? companyIdOf(session.organization);
}

/** legal_name головной компании; "" — профиль не заведён или имя не вписано. */
export async function companyLegalName(db: Db, companyId: string): Promise<string> {
  const { data, error } = await db
    .from("ma_company_profiles")
    .select("legal_name")
    .eq("organization_id", companyId)
    .maybeSingle();
  if (error) throw new Error(`legal name: ${error.message}`);
  return ((data as { legal_name?: string | null } | null)?.legal_name ?? "").trim();
}
