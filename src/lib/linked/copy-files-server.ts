// Копии файлов при передаче в связанную фирму (спек «Передача: общее», «Файлы»).
//
// Пути Storage начинаются с организации, и политика бакета проверяет первый
// сегмент — поэтому у получателя файлы КОПИРУЮТСЯ под его префикс, оригиналы
// остаются у отправителя. Копирует служебный ключ (решение F контролёра плана):
// копия из папки одной организации в папку другой под политиками бакета не
// проходит, а у сервисного ключа границ организаций нет вовсе.
// Поэтому граница здесь — проверки ниже:
//   • источник — ровно те пути, что вернуло превью ПОД СЕССИЕЙ человека (RLS
//     уже решила, что ему их видно), их подбирает действие, не браузер;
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
import { isTransferFolder, isUuid, transferCopyPath } from "./transfer-paths";

export type TransferCopySource = { bucket: string; from: string };
export type TransferCopy = { from: string; to: string };

/**
 * Скопировать файлы под папку записи у получателя. `targetFolder` —
 * `vehicleTransferFolder(...)` или `inventoryTransferFolder(...)`; первый сегмент
 * — организация получателя. Сбой любой копии — уже сделанные снимаются,
 * бросается `lnkErr_copy_failed`.
 */
export async function copyFilesForTransfer(
  paths: TransferCopySource[],
  targetFolder: string,
  transferKey: string,
): Promise<{ copied: TransferCopy[] }> {
  if (paths.length === 0) return { copied: [] };
  if (!isTransferFolder(targetFolder) || !isUuid(transferKey)) throw new ActionError("lnkErr_copy_failed");
  for (const p of paths) {
    // Источник — путь из строки базы; отвергаем только сегменты-переходы и пустые
    // (`a..pdf` в имени — обычный файл, а `../` — нет).
    if (typeof p.from !== "string" || !p.from || p.from.split("/").some((seg) => !seg || seg === "." || seg === "..")) {
      throw new ActionError("lnkErr_copy_failed");
    }
  }
  const admin = createAdminClient();
  const copied: (TransferCopy & { bucket: string })[] = [];
  for (const p of paths) {
    const to = transferCopyPath(p.from, targetFolder, transferKey);
    const { error } = await admin.storage.from(p.bucket).copy(p.from, to);
    if (error) {
      console.error("[company-transfers] copy failed:", p.from, error.message);
      await rollback(admin, copied);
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
