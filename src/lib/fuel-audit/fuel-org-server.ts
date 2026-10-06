// src/lib/fuel-audit/fuel-org-server.ts — головная организация по id любой локации (сервер).
//
// Пересчёты привязки и находок зовут из многих модулей (передача карты, закрепление машины,
// обход, туры, увольнение…) с id ТЕКУЩЕЙ локации. Данные топлива с 230 лежат в голове
// компании, поэтому вход приводим к голове здесь, один раз, а сигнатуры вызовов не трогаем.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

const cache = new Map<string, string>();

/**
 * Голова компании для `orgId` (сама голова — для головы). Служебный клиент: вызывается
 * уже ПОСЛЕ гарда вызывающего кода; наружу отдаёт только id организации той же компании.
 * Кэш на процесс: родитель локации не меняется (депо не переезжает в другую фирму).
 */
export async function fuelHeadOf(orgId: string): Promise<string> {
  const known = cache.get(orgId);
  if (known) return known;
  const { data, error } = await createAdminClient()
    .from("organizations").select("id, parent_id").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`fuelHeadOf: ${error.message}`);
  if (!data) throw new Error(`fuelHeadOf: organization ${orgId} not found`);
  const head = (data.parent_id as string | null) ?? (data.id as string);
  cache.set(orgId, head);
  return head;
}

/** Все локации компании (голова и депо) — для данных, что остаются в локациях: машины, карты. */
export async function fuelCompanyOrgIds(headId: string): Promise<string[]> {
  const { data, error } = await createAdminClient()
    .from("organizations").select("id").or(`id.eq.${headId},parent_id.eq.${headId}`);
  if (error) throw new Error(`fuelCompanyOrgIds: ${error.message}`);
  return (data ?? []).map((o) => o.id as string);
}
