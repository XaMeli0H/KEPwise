// «Прошлая история» и «эта запись в другой фирме» — серверное чтение (спек § «Блок
// «Прошлая история» в карточке», § «Доступ и переключение»).
//
// Всё — клиентом СЕССИИ. Журнал передач (237) читают члены стороны с правом на модуль
// вида; цепочку целиком отдаёт `transfer_chain` — тому, кто видит хотя бы одну её
// строку, и без id сторон, где человек не член (названия и даты — да). Кнопка «Открыть в фирме …» и экран «переключиться?»
// смотрят СОБСТВЕННЫЕ активные членства (`organization_members`), а не RLS записи: RLS
// пускает платформенного админа во все фирмы, а переключить cookie можно только туда,
// где человек член (`switchCompany`/`switchDepot` проверяют то же самое).
import "server-only";
import { cache } from "react";
import { getSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { createClient } from "@/lib/supabase/server";
import { historySegments, membershipOpens, withOpenRights, type OwnMembership, type PastSegment } from "./logic";
import { isUuid } from "./transfer-paths";
import type { TransferJournalRow, TransferKind } from "./types";

/** Собственные активные членства — один запрос на запрос страницы. */
const ownMemberships = cache(async (userId: string): Promise<OwnMembership[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_members")
    .select("organization_id, is_owner, module_access")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (error) throw new Error(`own_memberships: ${error.message}`);
  return (data ?? []) as OwnMembership[];
});

/**
 * Отрезки «Прошлой истории» записи: пусто — объект в другой фирме не бывал (или
 * журнал не прочитался: блок истории не должен ронять карточку). Ключ цепочки
 * (`object_key`) — из строки журнала, где запись — источник или получатель (её
 * человек видит по RLS), сама цепочка — `transfer_chain`.
 */
export async function loadPastHistory(kind: TransferKind, recordId: string): Promise<PastSegment[]> {
  if (!isUuid(recordId)) return [];
  const session = await getSessionContext();
  if (!session?.organization) return [];
  try {
    const supabase = await createClient();
    // Самая частая карточка — машина, которая никуда не уезжала: один короткий запрос
    // и выход. Членства читаем той же волной — второй ступени у пустой истории нет.
    const [{ data: touch, error }, memberships] = await Promise.all([
      supabase
        .from("company_transfers")
        .select("object_key")
        .eq("kind", kind)
        .or(`source_id.eq.${recordId},target_id.eq.${recordId}`)
        .order("transferred_at", { ascending: false })
        .limit(1),
      ownMemberships(session.userId),
    ]);
    if (error) throw new Error(error.message);
    const key = (touch?.[0] as { object_key: string } | undefined)?.object_key;
    if (!key) return [];
    // Цепочка целиком — функцией базы (решение W): RLS журнала показал бы члену фирмы В
    // только строку Б→В, и архивная карточка А сказала бы «сейчас в Б», когда машина
    // давно в В. Чужие стороны приходят без id — кнопки к ним не будет.
    const { data: chain, error: chainError } = await supabase.rpc("transfer_chain", { p_object_key: key });
    if (chainError) throw new Error(chainError.message);
    const rows = ((chain ?? []) as (TransferJournalRow & { kind: string })[]).filter((r) => r.kind === kind);
    const tz = session.organization.timezone;
    return withOpenRights(historySegments(rows, recordId, todayIn(tz), tz), recordId, kind, memberships);
  } catch (e) {
    console.error("[linked] past history:", e instanceof Error ? e.message : e);
    return [];
  }
}

/** Где живёт запись, если не в активной организации: для экрана «переключиться?». */
export type RecordOrg = {
  orgId: string;
  /** Головная фирма организации записи — её и переключает `switchCompany`. */
  companyId: string;
  companyName: string;
  /** Название локации, если запись не в головной; null — в головной. */
  placeName: string | null;
};

/**
 * Организация записи — ТОЛЬКО среди собственных активных членств человека с правом
 * открыть карточку вида; иначе null (страница скажет «не найдено», как и раньше, и по
 * id нельзя узнать, что запись где-то есть). Фирма должна быть в списке фирм сессии —
 * туда же смотрит `switchCompany`.
 */
export async function findRecordOrg(kind: TransferKind, id: string): Promise<RecordOrg | null> {
  if (!isUuid(id)) return null;
  const session = await getSessionContext();
  if (!session) return null;
  const supabase = await createClient();
  const [{ data: rec }, memberships] = await Promise.all([
    kind === "vehicle"
      ? supabase.from("vehicles").select("organization_id").eq("id", id).maybeSingle()
      : supabase.from("inventory_items").select("organization_id").eq("id", id).maybeSingle(),
    ownMemberships(session.userId).catch(() => [] as OwnMembership[]),
  ]);
  const orgId = (rec as { organization_id: string } | null)?.organization_id;
  if (!orgId) return null;
  const membership = memberships.find((m) => m.organization_id === orgId);
  if (!membership || !membershipOpens(kind, membership)) return null;
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, parent_id, location_name")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return null;
  const o = org as { id: string; name: string; parent_id: string | null; location_name: string | null };
  const companyId = o.parent_id ?? o.id;
  const company = session.companies.find((c) => c.id === companyId);
  if (!company) return null;
  return {
    orgId,
    companyId,
    companyName: company.name,
    placeName: o.parent_id ? o.location_name || o.name : null,
  };
}
