// «Заправки за период» в Excel: лист заправок и лист итогов по продуктам (спек § 4.5).
//
// Доступ — право fuel или «Отчёты»; читателя (сессия или сервисный ключ) и журнал
// выгрузки выбирает beginReportExport. Нет журнала — нет файла.
//
// Без параметров — текущий период счёта: строка в хабе «Отчёты» ведёт сюда без адреса, и
// человек получает то, что сейчас на экране «Заправки», а не пустой файл за год.
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { companyFileName } from "@/lib/export/file-name";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { periodFromSearch } from "@/lib/fuel-audit/period";
import { getTransactionsWith } from "@/lib/fuel-audit/query";
import { summarize } from "@/lib/fuel-audit/totals";
import { productTotalsSheet, transactionSheet } from "@/lib/fuel-audit/export-rows";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const url = new URL(request.url);
  const tz = session.organization.timezone;
  // «Сегодня» — в поясе фирмы: под утро по Берлину UTC-дата уехала бы на прошлый период счёта.
  const period = periodFromSearch(Object.fromEntries(url.searchParams), todayIn(tz));

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_transactions_export",
    details: { format: "xlsx", from: period.from, to: period.to },
  });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const rows = await getTransactionsWith(start.db, start.orgId, period);
  const labels = {
    t: (key: string) => t(locale, key),
    formatDateTime: (iso: string) => formatDateTime(iso, tz, locale),
  };

  const buffer = await buildWorkbook({
    sheets: [
      { sheetName: t(locale, "fuelExportSheetTransactions"), ...transactionSheet(rows, labels) },
      { sheetName: t(locale, "fuelExportSheetTotals"), ...productTotalsSheet(summarize(rows), labels) },
    ],
  });
  return xlsxResponse(
    buffer,
    companyFileName(session.organization.name, `fuel-transactions-${period.from}_${period.to}`),
  );
}
