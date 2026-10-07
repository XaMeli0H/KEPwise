// Чтение профилей принтеров фирмы. Под RLS пользователя: видны профили фирм, где у человека
// есть «Инвентарь», поэтому фильтр по головной организации обязателен — печатаем по своей.
import "server-only";
import { companyIdOf } from "@/lib/auth/active-org";
import type { OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { InventoryLabelProfile } from "@/types/inventory";
import { isPtouchModel, isTapeMm, tapeProblem, type PtouchModelKey, type TapeMm } from "./ptouch-models";

/** Головная организация сессии: профили общие на фирму, а не на локацию. */
export function labelProfileOrgId(session: OrgSessionContext): string {
  return session.company?.id ?? companyIdOf(session.organization);
}

/**
 * Профили фирмы по названию. Читает RLS пользователя, не админский клиент. Чтение
 * вспомогательное (карточка вещи, экран наклеек): сбой пишется в лог и даёт пустой список,
 * а не роняет экран — лист A4 печатается и без принтеров.
 */
export async function loadLabelProfiles(session: OrgSessionContext): Promise<InventoryLabelProfile[]> {
  const supabase = await createClient();
  // В список идут только поля, нужные экрану: без created_by и organization_id.
  // Профилей у фирмы единицы (по принтеру), потолок в 200 — страховка, readAll не нужен.
  const { data, error } = await supabase
    .from("inventory_label_profiles")
    .select("id, name, model, tape_mm, updated_at")
    .eq("organization_id", labelProfileOrgId(session))
    .order("name")
    .limit(200);
  if (error) {
    console.error("[inventory] label profiles:", error.message);
    return [];
  }
  return (data ?? []).map((r) => ({ ...r, tape_mm: Number(r.tape_mm) }));
}

export type TapeProfileResult =
  | { ok: true; model: PtouchModelKey; mm: TapeMm }
  | { ok: false; status: 404 | 409 | 422 | 500; code: string };

/**
 * Профиль ленты для печати (PDF и PNG — одно правило): по RLS пользователя и только своей
 * фирмы. Нет — 404, изменён после превью — 409, модель или лента вне каталога — 422.
 * tape_mm из numeric(4,1) приходит числом или строкой — приводим; updated_at сверяем как
 * момент времени (формат PostgREST «+00:00» и браузерный «Z» — одно и то же).
 */
export async function readTapeProfile(
  session: OrgSessionContext,
  profileId: string,
  profileUpdatedAt: string,
): Promise<TapeProfileResult> {
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("inventory_label_profiles")
    .select("id, model, tape_mm, updated_at")
    .eq("id", profileId)
    // RLS пускает профили всех фирм, где человек состоит; печатаем только по своей.
    .eq("organization_id", labelProfileOrgId(session))
    .maybeSingle();
  if (error) {
    console.error("[inventory/labels] profile:", error.message);
    return { ok: false, status: 500, code: "rptErrBuild" };
  }
  if (!profile) return { ok: false, status: 404, code: "invLblProfileGone" };
  if (Date.parse(String(profile.updated_at)) !== Date.parse(profileUpdatedAt)) {
    return { ok: false, status: 409, code: "invLblProfileChanged" };
  }
  const mm = Number(profile.tape_mm);
  if (tapeProblem(String(profile.model), mm) !== null || !isPtouchModel(profile.model) || !isTapeMm(mm)) {
    return { ok: false, status: 422, code: "invLblProfileUnsupported" };
  }
  return { ok: true, model: profile.model, mm };
}
