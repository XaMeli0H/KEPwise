// Копии файлов при передаче в связанную фирму (спек «Передача: общее», «Файлы»).
//
// Пути Storage начинаются с организации, и политика бакета проверяет первый
// сегмент — поэтому у получателя файлы КОПИРУЮТСЯ под его префикс, оригиналы
// остаются у отправителя. Копирует служебный ключ (решение F контролёра плана):
// копия из папки одной организации в папку другой под политиками бакета не
// проходит, а у сервисного ключа границ организаций нет вовсе.
// Поэтому граница здесь — проверки ниже, все ДО первой копии:
//   • источник привязан к передаваемой записи (`isTransferSourcePath`): машина —
//     ровно `<организация фирмы-источника>/<эта машина>/<имя>`, вещь — правило
//     «Инвентаря» для этой вещи под головной фирмы (240) или, у файлов до 240, под её
//     локацией; копия вещи ложится под ГОЛОВНУЮ получателя (243). Пути берутся из строк базы, а
//     у колонок `file_path`/`photo_path`/`receipt_path` проверки префикса в базе
//     нет: без привязки строку можно направить на объект чужой фирмы или на скан
//     больничного, и служебный ключ скопировал бы его получателю;
//   • бакет — только `documents` (там и документы машин, и файлы вещей);
//   • папка получателя — только `<uuid>/<uuid>/` или `<uuid>/inventory/<uuid>/`;
//   • имя копии помечено `transfer-<ключ попытки>-…` (transfer-paths.ts), и по
//     этой метке ночная уборка (`orphans-sweep-server.ts`) находит брошенные копии.
//
// Порядок передачи: копии → функция базы → при её отказе `removeCopies`. Сбой
// любой копии снимает уже сделанные и бросает: полупереданных файлов нет.
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  assertTransferSources,
  isTransferFolder,
  isUuid,
  transferCopyPath,
  type TransferCopySource,
  type TransferSourceBinding,
} from "./transfer-paths";

export type { TransferCopySource };
export type TransferCopy = { from: string; to: string };

/** Хранилище ответило «объекта нет» (файл потерян), а не сбоем связи или прав. */
function isMissingObject(error: { message?: string; status?: unknown; statusCode?: unknown }): boolean {
  return String(error.statusCode ?? error.status ?? "") === "404" || /not.?found/i.test(error.message ?? "");
}

/**
 * Скопировать файлы под папку записи у получателя. `targetFolder` —
 * `vehicleTransferFolder(...)` или `inventoryTransferFolder(...)`; первый сегмент
 * — организация получателя. `source` — привязка к передаваемой записи: путь вне
 * неё — `lnkErr_source_path_invalid` до первой копии. Исходного файла нет —
 * `lnkErr_source_file_missing:<label>`; любой другой сбой — `lnkErr_copy_failed`.
 * В обоих случаях уже сделанные копии снимаются.
 */
export async function copyFilesForTransfer(
  paths: TransferCopySource[],
  targetFolder: string,
  transferKey: string,
  source: TransferSourceBinding,
): Promise<{ copied: TransferCopy[] }> {
  if (paths.length === 0) return { copied: [] };
  assertTransferSources(paths, source);
  if (!isTransferFolder(targetFolder) || !isUuid(transferKey)) throw new ActionError("lnkErr_copy_failed");
  const admin = createAdminClient();
  const copied: (TransferCopy & { bucket: string })[] = [];
  for (const p of paths) {
    const to = transferCopyPath(p.from, targetFolder, transferKey);
    const { error } = await admin.storage.from(p.bucket).copy(p.from, to);
    if (error) {
      console.error("[company-transfers] copy failed:", p.from, error.message);
      await rollback(admin, copied);
      if (isMissingObject(error as { message?: string })) {
        const label = (p.label ?? "").trim();
        throw new ActionError(label ? `lnkErr_source_file_missing:${label}` : "lnkErr_source_file_missing");
      }
      throw new ActionError("lnkErr_copy_failed");
    }
    copied.push({ bucket: p.bucket, from: p.from, to });
  }
  return { copied: copied.map(({ from, to }) => ({ from, to })) };
}

/** Откат уже сделанных копий; не смогли — оставляем ночной уборке и говорим об этом в лог. */
async function rollback(admin: ReturnType<typeof createAdminClient>, copied: { bucket: string; to: string }[]) {
  const byBucket = new Map<string, string[]>();
  for (const c of copied) byBucket.set(c.bucket, [...(byBucket.get(c.bucket) ?? []), c.to]);
  for (const [bucket, to] of byBucket) {
    const { data, error } = await admin.storage.from(bucket).remove(to);
    if (error || (data ?? []).length !== to.length) {
      console.error("[company-transfers] copy rollback incomplete, sweep will pick it up:", to, error?.message ?? "");
    }
  }
}

/**
 * Снять копии передачи (функция базы отказала после копирования). Бросает
 * `lnkErr_copy_cleanup_failed`, если хранилище отказало или сняло не всё:
 * вызывающий решает, что важнее показать, — копии всё равно подберёт уборка.
 */
export async function removeCopies(to: string[], bucket: string = STORAGE_BUCKETS.documents): Promise<void> {
  if (to.length === 0) return;
  const { data, error } = await createAdminClient().storage.from(bucket).remove(to);
  if (error || (data ?? []).length !== to.length) {
    console.error("[company-transfers] remove copies failed:", to, error?.message ?? "partial");
    throw new ActionError("lnkErr_copy_cleanup_failed");
  }
}
