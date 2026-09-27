// Вложения чата (202) — правила без I/O, общие для браузера и сервера.
//
// Решение владельца 28.09 (В3): любые файлы до 15 МБ. Фото сжимается на
// телефоне тем же `compressImage` (JPEG ≤ ~500 КБ, 1600 px) и показывается в
// ленте. Всё прочее кладётся в бакет как `application/octet-stream` — такой
// объект браузер не открывает, а только сохраняет, и выдаём мы его только
// загрузкой (`Content-Disposition: attachment`): HTML, SVG или исполняемое из
// чата никогда не выполнится в браузере.
import { IMAGE_MAX_BYTES, isImageFile, storageObjectName } from "@/lib/storage/upload-rules";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { CHAT_FILE_MAX_BYTES } from "./rules";

export type ChatAttachmentKind = "image" | "file";

/** Тип объекта в бакете для вида вложения — ровно то, что разрешает бакет `chat`. */
export const CHAT_STORED_TYPE: Record<ChatAttachmentKind, string> = {
  image: "image/jpeg",
  file: "application/octet-stream",
};

type FileLike = { size: number; type: string; name: string };

/**
 * Вид вложения по выбранному файлу. HEIC/PNG/WebP — тоже фото: телефон
 * пережмёт их в JPEG. SVG — НЕ фото: это документ со скриптами, он уходит файлом.
 */
export function chatAttachmentKind(file: FileLike): ChatAttachmentKind {
  if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) return "file";
  return isImageFile(file) ? "image" : "file";
}

/** `null` — годится; иначе код отказа (переводится `uploadErrorKey`). */
export function checkChatFile(file: FileLike): "file_too_large" | null {
  const kind = chatAttachmentKind(file);
  const max = kind === "image" ? IMAGE_MAX_BYTES : CHAT_FILE_MAX_BYTES;
  return file.size > max || file.size <= 0 ? "file_too_large" : null;
}

/** Своя папка человека в компании: `<company>/<user>/`. Её требует политика бакета. */
export function chatFolder(companyId: string, userId: string): string {
  return `${companyId}/${userId}/`;
}

/** Имя объекта: случайный префикс + безопасное имя (исходное хранит строка вложения). */
export function chatObjectName(originalName: string, kind: ChatAttachmentKind, random: string): string {
  return `${random}-${storageObjectName(originalName, kind === "image", kind === "image" ? "photo" : "file")}`;
}

/** Путь лежит ровно в своей папке (один сегмент после неё). */
export function isOwnChatPath(path: unknown, companyId: string, userId: string): path is string {
  return typeof path === "string" && isOwnedObjectPath(path, chatFolder(companyId, userId));
}

/** Тип, который записало хранилище, совпадает с видом вложения. */
export function storedTypeMatches(contentType: string | null | undefined, kind: ChatAttachmentKind): boolean {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return type === CHAT_STORED_TYPE[kind];
}

/** JPEG по первым байтам: FF D8 FF. Фото мы кладём только таким. */
export function looksLikeJpeg(head: Uint8Array): boolean {
  return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

/** «2,4 МБ» / «380 КБ» — для подписи файла в ленте. */
export function formatBytes(n: number, locale = "de"): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  const fmt = (v: number, d: number) =>
    new Intl.NumberFormat(locale === "en" ? "en-GB" : locale, { maximumFractionDigits: d }).format(v);
  if (n >= 1024 * 1024) return `${fmt(n / (1024 * 1024), 1)} MB`;
  return `${fmt(Math.max(1, Math.round(n / 1024)), 0)} KB`;
}
