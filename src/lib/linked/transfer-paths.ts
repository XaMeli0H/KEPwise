// Пути копий файлов при передаче в связанную фирму (237/238). Без I/O — проверяется тестом.
// (ActionError — класс без I/O: проверку источника зовут и действие, и копировщик.)
//
// Куда кладём. Функции базы принимают копию только ровно в папке записи у
// получателя, одним именем без вложенных папок:
//   машина — `<организация получателя>/<id машины>/<имя>`        (237, vehicle-documents.ts)
//   вещь   — `<ГОЛОВНАЯ получателя>/inventory/<id вещи>/<имя>`    (238/243, inventory/paths.ts:
//            инвентарь общий на фирму, 240, — `target_org` превью вещи всегда головная)
// Поэтому отдельной «папки передачи» в пути быть не может, и метка живёт в ИМЕНИ:
// `transfer-<ключ попытки>-<имя оригинала>`. Браузер свои загрузки так не называет
// (`direct-upload.ts`: `<время>-<8 hex>-<имя>`), поэтому по метке ночная уборка
// (`orphans-sweep-server.ts`) узнаёт только копии передачи и ничьи больше.
import { ActionError } from "@/lib/actions/action-error";
import { inventoryItemFolder, isCompanyInventoryPath } from "@/lib/inventory/paths";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";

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

/**
 * Папка файлов вещи у получателя (со слэшем) — как `inventoryItemFolder`. `headOrgId` —
 * головная фирмы-получателя (`target_org` превью, 243): под папкой локации функция
 * передачи копию не примет.
 */
export function inventoryTransferFolder(headOrgId: string, itemId: string): string {
  return inventoryItemFolder(headOrgId, itemId);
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

/**
 * Откуда копируем — привязка к передаваемой записи. Пути приходят из строк базы
 * (`vehicle_documents.file_path`, `inventory_items.photo_path/receipt_path`), а
 * проверки префикса на этих колонках в базе нет: строку можно направить на
 * объект чужой фирмы или скан больничного. Копирует служебный ключ, поэтому
 * источник обязан быть файлом ЭТОЙ записи под одной из организаций фирмы-источника.
 */
export type TransferSourceBinding = {
  kind: "vehicle" | "inventory_item";
  /** Передаваемая машина или вещь (у отправителя). */
  recordId: string;
  /** Организации фирмы-источника: головная и её локации. */
  companyOrgIds: readonly string[];
};

/**
 * Машина — ровно `<организация фирмы>/<id машины>/<одно имя>` (папка
 * `vehicleDocFolder`); вещь — правило «Инвентаря» `isCompanyInventoryPath`
 * (после переезда файлы остаются под прежней локацией той же фирмы).
 */
export function isTransferSourcePath(from: string, source: TransferSourceBinding): boolean {
  if (typeof from !== "string" || !from || !isUuid(source.recordId)) return false;
  if (source.kind === "inventory_item") return isCompanyInventoryPath(source.companyOrgIds, from, source.recordId);
  const first = from.split("/")[0];
  if (!first || !source.companyOrgIds.includes(first)) return false;
  return isOwnedObjectPath(from, vehicleTransferFolder(first, source.recordId));
}

/** `label` — что назвать человеку, если исходного файла нет (вид документа, слот вещи). */
export type TransferCopySource = { bucket: string; from: string; label?: string };

/** Бакет копий передачи: и документы машин, и файлы вещей лежат в `documents`. */
const COPY_BUCKET = STORAGE_BUCKETS.documents;

/**
 * Все источники — файлы этой записи под фирмой-источником в бакете документов;
 * иначе `lnkErr_source_path_invalid`. Зовётся ДО первой копии и до функции базы.
 */
export function assertTransferSources(paths: readonly TransferCopySource[], source: TransferSourceBinding): void {
  for (const p of paths) {
    if (p.bucket !== COPY_BUCKET || !isTransferSourcePath(p.from, source)) {
      throw new ActionError("lnkErr_source_path_invalid");
    }
  }
}
