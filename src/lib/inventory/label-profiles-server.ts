// Чтение профилей принтеров фирмы. Под RLS пользователя: видны профили фирм, где у человека
// есть «Инвентарь», поэтому фильтр по головной организации обязателен — печатаем по своей.
import "server-only";
import { companyIdOf } from "@/lib/auth/active-org";
import type { OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { InventoryLabelProfile } from "@/types/inventory";

/** Головная организация сессии: профили общие на фирму, а не на локацию. */
export function labelProfileOrgId(session: OrgSessionContext): string {
  return session.company?.id ?? companyIdOf(session.organization);
}

/** Профили фирмы по названию. Читает RLS пользователя, не админский клиент. */
export async function loadLabelProfiles(session: OrgSessionContext): Promise<InventoryLabelProfile[]> {
  const supabase = await createClient();
  // В список идут только поля, нужные экрану: без created_by и organization_id.
  // Профилей у фирмы единицы (по принтеру), потолок в 200 — страховка, readAll не нужен.
  const { data, error } = await supabase
    .from("inventory_label_profiles")
    .select("id, name, model, tape_mm, show_name, updated_at")
    .eq("organization_id", labelProfileOrgId(session))
    .order("name")
    .limit(200);
  if (error) throw new Error(`inventory label profiles: ${error.message}`);
  return (data ?? []).map((r) => ({ ...r, tape_mm: Number(r.tape_mm) }));
}
