// Папка файлов вещи «Инвентаря» в бакете documents — граница служебного ключа.
//
//   <локация компании>/inventory/<вещь>/<имя>   — фото и чек (спек 5.3)
//
// Перенос вещи в другую локацию (inventory_move_item_to_location) переписывает
// organization_id строки, но не файлов: они остаются под префиксом ПРЕЖНЕЙ
// локации. Поэтому путь сверяется со списком локаций компании и ровно с папкой
// ЭТОЙ вещи, одним именем без вложенных папок и «..» (как employee-paths.ts).
//
// Без I/O: проверяется тестом.
import { isOwnedObjectPath } from "@/lib/storage/owned-path";

/** Папка вещи под локацией, со слэшем на конце: туда кладёт файлы браузер. */
export function inventoryItemFolder(orgId: string, itemId: string): string {
  return `${orgId}/inventory/${itemId}/`;
}

/** Путь — файл ЭТОЙ вещи в её папке под одной из локаций компании. */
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
