// src/lib/marktzugang/files.ts — имена и ссылки файлов справок. No I/O.

/**
 * Supabase отдаёт подписанную ссылку, по которой PDF открывается прямо в браузере.
 * Параметр download переводит её в скачивание и задаёт имя файла.
 */
export function downloadUrl(signedUrl: string, fileName: string): string {
  const separator = signedUrl.includes("?") ? "&" : "?";
  return `${signedUrl}${separator}download=${encodeURIComponent(fileName || "dokument")}`;
}

/**
 * Имя файла для показа и скачивания. У записей до миграции 076 колонки file_name
 * нет — тогда берём хвост пути и снимаем префикс "<doc_id>-", которым
 * разводились одноимённые файлы. Кириллица и умляуты в таком имени уже
 * потеряны (путь санитизирован) — это и есть причина, по которой колонку завели.
 */
export function displayFileName(fileName: string, filePath: string | null, docId: string): string {
  if (fileName) return fileName;
  if (!filePath) return "";
  const last = filePath.slice(filePath.lastIndexOf("/") + 1);
  return last.startsWith(`${docId}-`) ? last.slice(docId.length + 1) : last;
}
