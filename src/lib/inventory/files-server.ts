// Фото и чек вещи «Инвентаря»: ссылки и уборка служебным ключом — граница.
//
// Папка `documents/<организация>/inventory/<вещь>/` исключена из общего чтения
// участниками (223, спек 5.3): файлы отдаются временной ссылкой ПОСЛЕ проверки
// видимости вещи, как сканы Krankenschein (sick-notes-server.ts). Новые файлы лежат
// под головной (241), файлы до 240 — под префиксом своей локации: путь сверяется
// со списком организаций компании (`isCompanyInventoryPath`), а строка вещи
// читается на головной (`inventoryOrgId`) — инвентарь общий на фирму.
import "server-only";
import { hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { inventoryOrgId } from "./org";
import { inventoryItemFolder, isCompanyInventoryPath } from "./paths";

type OrgLike = { id: string; parent_id?: string | null };

/** Срок временной ссылки на файл вещи, секунд. */
export const ITEM_FILE_URL_TTL_S = 600;

/**
 * Временная ссылка на фото или чек вещи. `null` — нет права «Инвентаря» на
 * чтение, вещь не этой фирмы (или её место человеку не видно по RLS), путь не
 * записан в строке вещи либо лежит вне её папки под организациями компании.
 *
 * Строка читается ПОЛЬЗОВАТЕЛЬСКИМ клиентом: путь, которого нет в видимой
 * человеку строке, ссылки не получает, — подставить чужой путь нельзя.
 */
export async function signedItemFileUrl(
  session: OrgSessionContext,
  itemId: string,
  path: string,
): Promise<string | null> {
  if (!session?.organization || !hasModuleAccess(session, "inventory")) return null;
  if (!itemId || !path) return null;
  const supabase = await createClient();
  const { data: item } = await supabase
    .from("inventory_items")
    .select("id, photo_path, receipt_path")
    .eq("id", itemId)
    .eq("organization_id", inventoryOrgId(session))
    .maybeSingle();
  if (!item || (item.photo_path !== path && item.receipt_path !== path)) return null;
  const orgIds = await companyOrgIdsOf(session.organization);
  if (!isCompanyInventoryPath(orgIds, path, itemId)) return null;
  try {
    const { data } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .createSignedUrl(path, ITEM_FILE_URL_TTL_S);
    return data?.signedUrl ?? null;
  } catch {
    // Без ключа — без ссылки: карточка покажет, что файл есть, но не откроет.
    return null;
  }
}

/**
 * Снять файлы вещи служебным ключом. Вызывающий обязан уже пройти свой гард и
 * знать, что вещи больше нет (удаление, снятие добавленной по ошибке) или что
 * файл заменён. Берутся переданные пути и всё содержимое папки вещи под
 * `sweepOrgIds` (там могли остаться сироты неудачных загрузок); удаляется только
 * то, что лежит в папке ЭТОЙ вещи под локациями компании.
 */
export async function removeItemFiles(
  org: OrgLike,
  itemId: string,
  paths: (string | null | undefined)[],
  sweepOrgIds: string[] = [],
): Promise<{ removed: string[]; error: string | null }> {
  let admin;
  try {
    admin = createAdminClient();
  } catch (e) {
    return { removed: [], error: e instanceof Error ? e.message : "serviceKeyMissing" };
  }
  const bucket = admin.storage.from(STORAGE_BUCKETS.documents);
  const candidates = new Set(paths.filter((p): p is string => Boolean(p)));
  for (const orgId of new Set(sweepOrgIds)) {
    const folder = inventoryItemFolder(orgId, itemId);
    const { data } = await bucket.list(folder.slice(0, -1), { limit: 100 });
    for (const obj of data ?? []) if (obj.name) candidates.add(`${folder}${obj.name}`);
  }
  if (!candidates.size) return { removed: [], error: null };
  const orgIds = await companyOrgIdsOf(org);
  const own = [...candidates].filter((p) => isCompanyInventoryPath(orgIds, p, itemId));
  if (!own.length) return { removed: [], error: null };
  const { error } = await bucket.remove(own);
  return { removed: error ? [] : own, error: error?.message ?? null };
}
