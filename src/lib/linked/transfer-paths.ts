// Пути копий файлов при передаче в связанную фирму (237/238). Без I/O — проверяется тестом.
//
// Куда кладём. Функции базы принимают копию только ровно в папке записи у
// получателя, одним именем без вложенных папок:
//   машина — `<организация получателя>/<id машины>/<имя>`        (237, vehicle-documents.ts)
//   вещь   — `<организация получателя>/inventory/<id вещи>/<имя>` (238, inventory/paths.ts)
// Поэтому отдельной «папки передачи» в пути быть не может, и метка живёт в ИМЕНИ:
// `transfer-<ключ попытки>-<имя оригинала>`. Браузер свои загрузки так не называет
// (`direct-upload.ts`: `<время>-<8 hex>-<имя>`), поэтому по метке ночная уборка
// (`orphans-sweep-server.ts`) узнаёт только копии передачи и ничьи больше.
import { inventoryItemFolder } from "@/lib/inventory/paths";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`, "i");

/** Начало имени копии передачи. */
export const TRANSFER_COPY_PREFIX = "transfer-";

/** Имя — копия передачи: `transfer-<uuid>-<что-то>`. */
const COPY_NAME_RE = new RegExp(`^${TRANSFER_COPY_PREFIX}${UUID}-.+$`, "i");

/** Длина остатка имени оригинала: путь вещи в базе ограничен 500 символами (223). */
const MAX_TAIL = 160;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/** Папка документов машины у получателя (со слэшем) — как `vehicleDocFolder`. */
export function vehicleTransferFolder(targetOrgId: string, vehicleId: string): string {
  return `${targetOrgId}/${vehicleId}/`;
}

/** Папка файлов вещи у получателя (со слэшем) — как `inventoryItemFolder`. */
export function inventoryTransferFolder(targetOrgId: string, itemId: string): string {
  return inventoryItemFolder(targetOrgId, itemId);
}

/**
 * Папка, в которую копия передачи вообще может лечь: `<uuid>/<uuid>/` или
 * `<uuid>/inventory/<uuid>/`. Копирует служебный ключ, границ организаций он не
 * знает — поэтому форму папки сверяем здесь, а не верим вызывающему.
 */
export function isTransferFolder(folder: string): boolean {
  const parts = folder.split("/");
  if (parts.length === 3 && parts[2] === "") return isUuid(parts[0]) && isUuid(parts[1]);
  if (parts.length === 4 && parts[3] === "") return isUuid(parts[0]) && parts[1] === "inventory" && isUuid(parts[2]);
  return false;
}

/** Имя копии: метка с ключом попытки + хвост имени оригинала (без папок). */
export function transferCopyName(from: string, transferKey: string): string {
  // «..» в имени функции базы отвергают целиком (защита пути) — сводим к одной точке.
  const base = from.slice(from.lastIndexOf("/") + 1).replace(/\.{2,}/g, ".") || "file";
  const tail = base.length > MAX_TAIL ? base.slice(base.length - MAX_TAIL) : base;
  return `${TRANSFER_COPY_PREFIX}${transferKey}-${tail}`;
}

/** Полный путь копии у получателя. */
export function transferCopyPath(from: string, targetFolder: string, transferKey: string): string {
  return `${targetFolder}${transferCopyName(from, transferKey)}`;
}

/** Имя файла — копия передачи (её и только её может снять ночная уборка). */
export function isTransferCopyName(name: string): boolean {
  return COPY_NAME_RE.test(name);
}
