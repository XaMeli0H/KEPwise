// src/lib/fuel-audit/export-request.ts — разбор адреса выгрузки топлива (только сервер).
//
// Отдельно от `export-params.ts`, потому что здесь нужен список локалей из `messages.ts`,
// а тот тянет все шесть словарей — в браузер ему нельзя.
//
// Язык документа выбирается ОТДЕЛЬНО от языка интерфейса (решение 54): файл уходит
// внешнему счетоводу, который интерфейса не видел. Не передали или передали мусор —
// берём язык человека, а не немецкий молча.
import { parseExportFormat, type ExportFormat } from "@/lib/export/format";
import { LOCALES, type Locale } from "@/lib/i18n/messages";
import { periodFromSearch, type Period } from "./period";

export type FuelExportRequest = {
  period: Period;
  locale: Locale;
  format: ExportFormat;
  /** Имена водителей. По умолчанию ВЫКЛЮЧЕНО (решение 47), даже у человека со всеми правами. */
  showNames: boolean;
};

export function parseFuelExportRequest(
  params: URLSearchParams,
  fallbackLocale: Locale,
  /** «Сегодня» в поясе фирмы: в UTC до двух ночи по Берлину это вчера. */
  today: string,
): FuelExportRequest {
  const raw = Object.fromEntries(params);
  const loc = params.get("locale");
  return {
    period: periodFromSearch(raw, today),
    locale: (LOCALES as string[]).includes(loc ?? "") ? (loc as Locale) : fallbackLocale,
    format: parseExportFormat(params.get("format")),
    showNames: params.get("names") === "1",
  };
}
