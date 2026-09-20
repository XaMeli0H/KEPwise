// src/lib/export/format.ts — формат выгружаемого файла.
//
// Отдельный крошечный модуль, потому что тип нужен и серверу (маршрут собирает
// файл), и клиенту (экран выбора): тянуть ради него `send.ts` в браузер значило бы
// тянуть за собой exceljs.
export type ExportFormat = "xlsx" | "csv";

export const EXPORT_FORMATS: ExportFormat[] = ["xlsx", "csv"];

export function parseExportFormat(raw: string | null | undefined): ExportFormat {
  return raw === "csv" ? "csv" : "xlsx";
}
