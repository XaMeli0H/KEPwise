// src/lib/personnel/company-legal-name-server.ts — юридическое имя работодателя.
//
// Для Personalfragebogen работодатель — головная компания (корень parent_id),
// а не депо: договор заключает юрлицо. Имя по реестру Marktzugang
// (`ma_company_profiles.legal_name`, 209) — первым; нет его — название самой
// головной компании в KEPwise. До 02.10 брали только реестр, и анкета без
// Marktzugang выходила без фирмы, а в Marktzugang фирму заводят лишь после
// всех её документов — анкете такое условие не нужно (решение владельца 02.10).
// Название локации («Depot Köln») не подставляется никогда: берём корень.
//
// Один путь чтения для карточки и PDF: головную компанию знает сессия
// (`session.company`, иначе parent_id организации), поэтому оба запроса идут
// одной волной, без подъёма по цепочке организаций ступеньками.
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

/** Имя работодателя: legal_name из Marktzugang, иначе название головной компании; "" — нет ни того, ни другого. */
export async function companyLegalName(db: Db, companyId: string): Promise<string> {
  const [profile, org] = await Promise.all([
    db.from("ma_company_profiles").select("legal_name").eq("organization_id", companyId).maybeSingle(),
    db.from("organizations").select("name").eq("id", companyId).maybeSingle(),
  ]);
  if (profile.error) throw new Error(`legal name: ${profile.error.message}`);
  if (org.error) throw new Error(`legal name: ${org.error.message}`);
  const legal = ((profile.data as { legal_name?: string | null } | null)?.legal_name ?? "").trim();
  return legal || ((org.data as { name?: string | null } | null)?.name ?? "").trim();
}
