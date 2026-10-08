// Локации фирмы и их подписи для «Инвентаря». Сервисный ключ нужен, потому что человек
// с правом в одной локации должен видеть, СКОЛЬКО локаций у фирмы (от этого зависит,
// показывать ли уровень локации), хотя членства в остальных у него нет.
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyLocationIds } from "./export-rows";
import { inventoryOrgId } from "./org";
import type { LocationInfo } from "./place-tree";

/**
 * Все локации фирмы с подписями: головная первой, остальные по подписи. Подпись — по
 * правилу `inventory_org_label`: у головной `location_name`, пусто — название фирмы
 * (не «Основная»: подпись попадает в снимки и выгрузки), у депо — своё имя.
 * Идентификатор фирмы — только из сессии. Сбой — исключение: молча суженный до одной
 * локации список скрыл бы уровень локации.
 */
export async function locationLabelsForCompany(session: OrgSessionContext): Promise<LocationInfo[]> {
  return locationLabelsForHead(inventoryOrgId(session));
}

/**
 * То же для головной организации, известной не из сессии, — фирмы записи, которую
 * человек открывает из другой своей фирмы (`findRecordOrg`). Вызывающий обязан уже
 * проверить, что человек — член этой фирмы с правом «Инвентаря».
 */
export async function locationLabelsForHead(companyId: string): Promise<LocationInfo[]> {
  const admin = createAdminClient();
  const { data: ids, error: idsErr } = await admin.rpc("company_org_ids", { p_company: companyId });
  const orgIds = companyLocationIds(ids, idsErr, companyId);
  const { data, error } = await admin
    .from("organizations")
    .select("id, name, parent_id, location_name")
    .in("id", orgIds)
    .limit(500);
  if (error) throw new Error(`inventory locations: ${error.message}`);
  const rows = (data ?? []) as { id: string; name: string; parent_id: string | null; location_name: string | null }[];
  return rows
    .map((o) => ({
      orgId: o.id,
      isHead: o.parent_id === null,
      label: (o.parent_id === null ? (o.location_name ?? "").trim() || o.name : o.name),
    }))
    .sort((a, b) => (a.isHead === b.isHead ? a.label.localeCompare(b.label) : a.isHead ? -1 : 1))
    .map(({ orgId, label }) => ({ orgId, label }));
}
