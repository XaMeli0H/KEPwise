import { getSessionContext } from "@/lib/auth/session";
import { getRepairs } from "@/lib/maintenance/query";
import { severityLabel, statusLabel } from "@/lib/maintenance/labels";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";

// Доступ — право maintenance или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — файла нет.
export async function GET(req: Request) {
  const format = parseExportFormat(new URL(req.url).searchParams.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "maintenance", report: "maintenance_export", details: { format } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const repairs = await getRepairs(start.orgId, null, start.db);

  const headers = [
    t(locale, "repairVehicle"),
    t(locale, "repairDate"),
    t(locale, "repairDefect"),
    t(locale, "repairSeverity"),
    t(locale, "repairExternal"),
    t(locale, "repairServiceName"),
    t(locale, "repairWarranty"),
    t(locale, "repairStatus"),
    t(locale, "repairLabor"),
    t(locale, "repairParts"),
    t(locale, "repairTotalLabel"),
    t(locale, "repairInvoice"),
  ];

  // PDF — текущий год до сегодня плюс все незаконченные ремонты (решение владельца
  // 02.10 и /qa 02.10). Excel и CSV — за всё время.
  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const picked = since ? repairs.filter((r) => keepInPdfYear(r.occurred_on, today, r.status !== "done")) : repairs;

  const data = picked.map((r) => [
    r.fleetNumber,
    r.occurred_on,
    r.description.replace(/[\r\n]+/g, " "),
    severityLabel(r.severity, locale),
    r.is_external ? t(locale, "yes") : t(locale, "no"),
    r.service_name,
    r.under_warranty ? t(locale, "yes") : t(locale, "no"),
    statusLabel(r.status, locale),
    Number(r.labor_cost.toFixed(2)),
    Number(r.partsCost.toFixed(2)),
    Number(r.total.toFixed(2)),
    r.invoice_number,
  ]);

  return sendSheets({
    sheets: [withEmptyNote({ sheetName: t(locale, "maintenance"), headers, rows: data }, t(locale, "exportEmpty"))],
    pdfSheets: since ? [{ ...withEmptyNote({ sheetName: t(locale, "maintenance"), headers, rows: data }, t(locale, "exportEmpty")), note: t(locale, "pdfOpenIncluded") }] : undefined,
    format,
    file: {
      what: t(locale, "rptRepairsExport"),
      company: fileCompanyLabel(session),
      // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
      ...(since ? { period: { from: since, to: today } } : { date: today }),
    },
    locale,
  });
}
