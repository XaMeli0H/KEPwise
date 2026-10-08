// Папка файлов вещи «Инвентаря» в бакете documents — граница служебного ключа.
//
//   <головная>/inventory/<вещь>/<имя>   — фото и чек (спек 2026-10-08 § 5, 241)
//
// Инвентарь общий на фирму: новые загрузки идут только в папку под головной
// организацией (`isItemUploadPath`). Файлы до 240 остались под префиксом своей
// локации — их читают и снимают по списку организаций компании
// (`isCompanyInventoryPath`), но новых туда не кладут. Путь — ровно папка ЭТОЙ
// вещи, одно имя без вложенных папок и «..» (как employee-paths.ts).
//
// Без I/O: проверяется тестом.
import { isOwnedObjectPath } from "@/lib/storage/owned-path";

/** Папка вещи под организацией, со слэшем на конце; браузер кладёт файлы под головную. */
export function inventoryItemFolder(orgId: string, itemId: string): string {
  return `${orgId}/inventory/${itemId}/`;
}

/**
 * Путь новой загрузки — файл ЭТОЙ вещи в её папке под головной организацией. Старые
 * папки локаций сюда не годятся: туда новые файлы не пишутся (политика хранилища 241
 * пустит вставку только под головной).
 */
export function isItemUploadPath(headId: string, path: string, itemId: string): boolean {
  if (!headId || !itemId || typeof path !== "string") return false;
  return isOwnedObjectPath(path, inventoryItemFolder(headId, itemId));
}

/** Путь — файл ЭТОЙ вещи в её папке под одной из организаций компании (чтение, уборка). */
export function isCompanyInventoryPath(
  companyOrgIds: readonly string[],
  path: string,
  itemId: string,
): boolean {
  if (!itemId || typeof path !== "string") return false;
  const first = path.split("/")[0];
  if (!first || !companyOrgIds.includes(first)) return false;
  return isOwnedObjectPath(path, inventoryItemFolder(first, itemId));
}

/**
 * Какие прежние файлы снять, когда у вещи заменили или убрали фото/чек.
 *
 * Чек (Beleg) не удаляется никогда, пока вещь жива: это первичный документ
 * покупки, его хранят 10 лет (§ 147 AO), а событие `edited` в журнале ссылается
 * на прежний путь (решение R8). Фото — не документ: прежнее снимается, как у
 * фото сотрудника. Тот же путь, присланный повторно, — не замена.
 */
export function replacedFilesToRemove(
  slot: "photo" | "receipt",
  prev: string | null | undefined,
  next: string | null | undefined,
): string[] {
  if (slot !== "photo" || !prev || prev === next) return [];
  return [prev];
}
