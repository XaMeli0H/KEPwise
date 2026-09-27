// Правила файла, который браузер кладёт в Storage сам, мимо server action.
//
// Почему мимо: тело server action ограничено 2 МБ (next.config.ts,
// `serverActions.bodySizeLimit`), а фото с телефона весит 2–6 МБ, скан договора
// в PDF — 3–8 МБ. Поэтому файл уходит напрямую в бакет, а действие получает
// только путь и сверяет его (`assertUploadedObject`).
//
// Чистые функции: их зовёт и браузер (сказать человеку «слишком большой» ДО
// загрузки), и сервер (проверить то, что в бакете оказалось на самом деле).
// Правило одно — обещание «до 15 МБ» в подсказке и отказ сервера не
// разъезжаются.

/** PDF — как есть, до 15 МБ: столько обещают подсказки «Foto oder PDF, bis 15 MB». */
export const PDF_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Фото ДО сжатия. Браузер ужимает его до ~500 КБ (1600 px, JPEG), поэтому
 * исходник может быть больше PDF-потолка; выше 40 МБ телефон не снимает, а
 * декодировать такое в canvas на слабом телефоне — риск повесить вкладку.
 */
export const IMAGE_MAX_BYTES = 40 * 1024 * 1024;

/** Что допускает поле: только фото (фото сотрудника) или фото и PDF (сканы). */
export type UploadAccept = "image" | "image_or_pdf";

export type UploadCheckError = "file_too_large" | "file_type_unsupported";

/** Атрибут `accept` у `<input type="file">` — HEIC с iPhone указан явно. */
export const UPLOAD_ACCEPT_ATTR: Record<UploadAccept, string> = {
  image: "image/*,.heic,.heif",
  image_or_pdf: "image/*,.heic,.heif,application/pdf,.pdf",
};

type FileLike = { size: number; type: string; name: string };

export function isImageFile(file: Pick<FileLike, "type" | "name">): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name);
}

export function isPdfFile(file: Pick<FileLike, "type" | "name">): boolean {
  return /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
}

/** `null` — файл годится; иначе код отказа (переводится в поле формы). */
export function checkUploadFile(file: FileLike, accept: UploadAccept): UploadCheckError | null {
  if (isImageFile(file)) return file.size > IMAGE_MAX_BYTES ? "file_too_large" : null;
  if (accept === "image_or_pdf" && isPdfFile(file)) {
    return file.size > PDF_MAX_BYTES ? "file_too_large" : null;
  }
  return "file_type_unsupported";
}

/**
 * Имя объекта в бакете: только безопасные знаки (кириллица и умляуты — в «_»),
 * не длиннее 100 знаков, у фото расширение `.jpg` — браузер пережал его в JPEG.
 * Исходное имя для скачивания хранит строка (`file_name`), не путь.
 */
export function storageObjectName(originalName: string, asJpeg: boolean, fallback = "scan"): string {
  let name = originalName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "") || fallback;
  if (asJpeg) name = name.replace(/\.[^.]+$/, "") + ".jpg";
  if (name.length > 100) name = name.slice(name.length - 100);
  return name;
}

/**
 * Что сервер принимает из бакета: браузер кладёт ТОЛЬКО JPEG (сжатое фото) и
 * PDF. Иной тип значит, что загрузку сделали мимо нашего загрузчика.
 */
export function allowedStoredType(contentType: string | undefined | null, accept: UploadAccept): boolean {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpeg") return true;
  return accept === "image_or_pdf" && type === "application/pdf";
}

/**
 * Потолок того, что лежит в бакете: PDF до 15 МБ, сжатое фото — меньше
 * мегабайта, поэтому один потолок годится обоим.
 */
export const STORED_MAX_BYTES = PDF_MAX_BYTES;
