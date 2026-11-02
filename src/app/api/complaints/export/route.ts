import { getSessionContext } from "@/lib/auth/session";
import { orgHolidays } from "@/lib/complaints/people-server";
import { getAllExtraParcels, getComplaints } from "@/lib/complaints/query";
import { complaintExportHeaders, complaintExportRow } from "@/lib/complaints/export-rows";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { exportInline, keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { isClosed } from "@/lib/complaints/status";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";

// Доступ — право claims или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — файла нет.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const format = parseExportFormat(params.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "claims", report: "complaints_export", details: { format } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  // strict: сбой чтения — ошибка, а не молча неполный файл.
  const { holidays } = await orgHolidays(session);
  const timeZone = session.organization.timezone;
  // Только «Отчёты» (служебный ключ): функция имён водителей спрашивает право у вошедшего и
  // служебному ключу отдала бы пусто — имена читаем прямо, в локациях компании.
  const serviceNameOrgIds = start.reader === "service" ? await companyOrgIdsOf(session.organization) : undefined;
  const [rows, extras] = await Promise.all([
    getComplaints(start.orgId, null, start.db, { strict: true, holidays, timeZone, serviceNameOrgIds }),
    getAllExtraParcels(start.orgId, start.db),
  ]);

  const headers = complaintExportHeaders(locale);

  // PDF — текущий год до сегодня плюс всё незакрытое (решение владельца 02.10 и
  // /qa 02.10): «всё время» через пару лет — десятки страниц, но открытую
  // декабрьскую жалобу в январе прятать нельзя. Excel и CSV — за всё время.
  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const picked = since ? rows.filter((c) => keepInPdfYear(c.occurred_on, today, !isClosed(c.status))) : rows;

  const data = picked.map((c) => complaintExportRow(c, extras.get(c.id) ?? [], locale, timeZone));

  return sendSheets({
    sheets: [withEmptyNote({ sheetName: t(locale, "claims"), headers, rows: data }, t(locale, "exportEmpty"))],
    pdfSheets: since ? [{ ...withEmptyNote({ sheetName: t(locale, "claims"), headers, rows: data }, t(locale, "exportEmpty")), note: t(locale, "pdfOpenIncluded") }] : undefined,
    format,
    inline: exportInline(params, format),
    file: {
      what: t(locale, "rptComplaintsExport"),
      company: fileCompanyLabel(session),
      // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
      ...(since ? { period: { from: since, to: today } } : { date: today }),
    },
    locale,
  });
}
