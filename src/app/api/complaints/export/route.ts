import { getSessionContext } from "@/lib/auth/session";
import { orgHolidays } from "@/lib/complaints/people-server";
import { getComplaints } from "@/lib/complaints/query";
import { typeLabel, glsLabel, internalLabel } from "@/lib/complaints/labels";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { isResolved } from "@/lib/complaints/calc";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";

// Доступ — право claims или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — файла нет.
export async function GET(req: Request) {
  const format = parseExportFormat(new URL(req.url).searchParams.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "claims", report: "complaints_export", details: { format } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  // strict: сбой чтения — ошибка, а не молча неполный файл.
  const { holidays } = await orgHolidays(session);
  const rows = await getComplaints(start.orgId, null, start.db, {
    strict: true,
    holidays,
    timeZone: session.organization.timezone,
  });

  const headers = [
    t(locale, "repairDate"),
    t(locale, "complaintParcel"),
    t(locale, "complaintDriver"),
    t(locale, "complaintType"),
    t(locale, "complaintDesc"),
    t(locale, "complaintGls"),
    t(locale, "complaintInternal"),
    t(locale, "complaintValue"),
    t(locale, "complaintOverdue"),
  ];

  // PDF — текущий год до сегодня плюс всё незакрытое (решение владельца 02.10 и
  // /qa 02.10): «всё время» через пару лет — десятки страниц, но открытую
  // декабрьскую жалобу в январе прятать нельзя. Excel и CSV — за всё время.
  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const picked = since ? rows.filter((c) => keepInPdfYear(c.occurred_on, today, !isResolved(c.internal_status))) : rows;

  const data = picked.map((c) => [
    c.occurred_on,
    c.parcel_number,
    c.driverName,
    typeLabel(c.type, locale),
    c.description.replace(/[\r\n]+/g, " "),
    glsLabel(c.gls_status, locale),
    internalLabel(c.internal_status, locale),
    Number(c.value.toFixed(2)),
    c.deadline.tone === "overdue" ? t(locale, "yes") : t(locale, "no"),
  ]);

  return sendSheets({
    sheets: [withEmptyNote({ sheetName: t(locale, "claims"), headers, rows: data }, t(locale, "exportEmpty"))],
    pdfSheets: since ? [{ ...withEmptyNote({ sheetName: t(locale, "claims"), headers, rows: data }, t(locale, "exportEmpty")), note: t(locale, "pdfOpenIncluded") }] : undefined,
    format,
    file: {
      what: t(locale, "rptComplaintsExport"),
      company: fileCompanyLabel(session),
      // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
      ...(since ? { period: { from: since, to: today } } : { date: today }),
    },
    locale,
  });
}
