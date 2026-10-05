// src/lib/briefings/sheet-scan-server.ts — серверная проверка скана бумажного
// подписного листа, который браузер положил в бакет `signatures` сам (200).
//
// Порядок — как у `assertUploadedObject` (uploaded-object-server.ts), но для
// бакета подписей и строже по содержимому:
//   1. путь — ровно в папке листов ЭТОЙ ведомости своей организации
//      (`<org>/briefing/<id>/sheet/<имя>`), иначе подпись сослалась бы на чужой
//      объект;
//   2. объект существует, не пуст и не больше PAPER_SHEET_MAX_BYTES;
//   3. тип, записанный хранилищем, — тот, что кладёт наш загрузчик (JPEG или
//      PDF, `allowedStoredType`), и первые байты с ним сходятся
//      (`sniffPaperScan`): расширение и заявленный тип сами по себе не в счёт.
// Не прошёл 2–3 — объект убирается, но ТОЛЬКО если на него не ссылается ни
// одна подпись (BS1): путь из браузера мог указывать на уже приложенный лист,
// и уборка служебным ключом стёрла бы улику. Удалять из бакета подписей
// обычная политика не даёт никому, поэтому уборка — только здесь.
//
// Метаданные и начало файла читает сервисный ключ — ПОСЛЕ гарда действия
// (право compliance: edit уже проверено), путь сверен до обращения.
import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { allowedStoredType } from "@/lib/storage/upload-rules";
import { PAPER_SHEET_MAX_BYTES, sniffPaperScan } from "./paper-scan";
import { isReadablePdf } from "./annex-server";

/** Папка листов ведомости в бакете `signatures` — со слэшем на конце. */
export function briefingSheetFolder(orgId: string, briefingId: string): string {
  return `${orgId}/briefing/${briefingId}/sheet/`;
}

/**
 * Ссылается ли на объект бакета подписей хоть одна строка: подпись участника
 * или подпись проводившего. `null` — не удалось проверить (тогда объект не
 * трогаем: лучше сирота, чем потерянная улика).
 */
export async function signatureReferenced(orgId: string, path: string): Promise<boolean | null> {
  try {
    const admin = createAdminClient();
    const [byParticipant, byBriefing] = await Promise.all([
      admin
        .from("staff_briefing_participants")
        .select("id")
        .eq("organization_id", orgId)
        .eq("signature_path", path)
        .limit(1),
      admin
        .from("staff_briefings")
        .select("id")
        .eq("organization_id", orgId)
        .eq("instructor_signature_path", path)
        .limit(1),
    ]);
    if (byParticipant.error || byBriefing.error) return null;
    return (byParticipant.data?.length ?? 0) > 0 || (byBriefing.data?.length ?? 0) > 0;
  } catch {
    return null;
  }
}

/**
 * Убрать загруженный в бакет подписей объект после неудачной записи — только
 * если на него никто не ссылается (BS1, BS3). Тихо: сбой уборки не должен
 * заслонять настоящую причину отказа.
 */
export async function removeSignatureIfUnreferenced(orgId: string, path: string): Promise<void> {
  const referenced = await signatureReferenced(orgId, path);
  if (referenced !== false) return;
  try {
    const { error } = await createAdminClient().storage.from(STORAGE_BUCKETS.signatures).remove([path]);
    if (error) console.error("[signatures] orphan not removed:", error.message);
  } catch (e) {
    console.error("[signatures] orphan not removed:", e instanceof Error ? e.message : e);
  }
}

export async function verifySheetScan(path: string, folder: string): Promise<void> {
  if (typeof path !== "string" || !isOwnedObjectPath(path, folder)) throw new ActionError("Forbidden");
  const orgId = folder.split("/")[0];

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    throw new ActionError("serviceKeyMissing");
  }
  const bucket = admin.storage.from(STORAGE_BUCKETS.signatures);
  const { data: info, error } = await bucket.info(path);
  if (error || !info) throw new ActionError("errUploadFailed");

  const size = Number(info.size ?? (info.metadata as { size?: number } | undefined)?.size ?? 0);
  const type = info.contentType ?? (info.metadata as { mimetype?: string } | undefined)?.mimetype ?? null;
  const reject = async (code: string): Promise<never> => {
    await removeSignatureIfUnreferenced(orgId, path);
    throw new ActionError(code);
  };
  if (size <= 0) await reject("briefingSignatureInvalid");
  if (size > PAPER_SHEET_MAX_BYTES) await reject("briefingSheetTooLarge");
  // PNG — тоже скан (sniffPaperScan его знает), хотя наш загрузчик фото
  // сжимает в JPEG: снимок экрана с планшета приходит как есть.
  const declaredType = (type ?? "").split(";")[0].trim().toLowerCase();
  if (!allowedStoredType(type, "image_or_pdf") && declaredType !== "image/png") {
    await reject("briefingSignatureInvalid");
  }

  // Начало файла — скачиванием самого объекта: размер уже проверен (≤ 15 МБ).
  // Ранее здесь был ranged fetch по подписанной ссылке с отменой потока — в
  // прод-сборке Next (пропатченный fetch) он повисал на отмене, и действие не
  // возвращалось вовсе.
  const file = await bucket.download(path);
  if (file.error || !file.data) {
    console.error("[sheet-scan] файл не скачался:", file.error?.message);
    throw new ActionError("errUploadFailed");
  }
  const head = new Uint8Array(await file.data.slice(0, 16).arrayBuffer());
  const sniffed = sniffPaperScan(head);
  // Первые байты обязаны совпасть с типом, который записало хранилище: PDF,
  // объявленный картинкой (и наоборот), — не наш загрузчик.
  if (!sniffed || sniffed.contentType !== declaredType) await reject("briefingSignatureInvalid");
  // PDF-лист, который не вклеится приложением в Nachweis (зашифрован, битый):
  // отказ сейчас — после закрытия ведомости лист уже не заменить.
  if (sniffed?.contentType === "application/pdf" && !(await isReadablePdf(new Uint8Array(await file.data.arrayBuffer())))) {
    await reject("briefingScanPdfUnreadable");
  }
}
