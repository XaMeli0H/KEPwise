import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { getCompanyRepairs } from "@/lib/maintenance/query";
import { isOpenRepair, repairExportHeaders, repairExportRows } from "@/lib/reports/repairs-export";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";

// Выгрузка ремонтов — по ФИРМЕ, а не по активной локации (мастерская общая, 246/247):
// доступ решает право «Мастерская» в любой организации фирмы (`workshopPageRights`), как у
// страницы «Ремонты». Журнал выгрузки пишет beginReportExport (спек досье § 4, § 9); не
// записан журнал — файла нет. Читает getCompanyRepairs под правами человека (RLS по фирме),
// страницами (readAll): отдельно живые и отменённые — отменённые в файле видны, в суммах нулевые.
export async function GET(req: Request) {
  const format = parseExportFormat(new URL(req.url).searchParams.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!hasOrgContext(session)) return new Response("Forbidden", { status: 403 });
  const rights = await workshopPageRights(session);
  if (!rights.view) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, { module: "maintenance", report: "maintenance_export", details: { format } });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const [active, cancelled] = await Promise.all([
    getCompanyRepairs(rights.companyId),
    getCompanyRepairs(rights.companyId, { stage: "cancelled" }),
  ]);
  // Новые сверху, как в списке: по дате работы, затем по времени записи.
  const repairs = [...active, ...cancelled].sort(
    (a, b) =>
      b.occurred_on.localeCompare(a.occurred_on) ||
      b.recorded_at.localeCompare(a.recorded_at) ||
      a.id.localeCompare(b.id),
  );

  const headers = repairExportHeaders(locale);

  // PDF — текущий год до сегодня плюс все незаконченные ремонты (решение владельца
  // 02.10 и /qa 02.10). Excel и CSV — за всё время.
  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const picked = since ? repairs.filter((r) => keepInPdfYear(r.occurred_on, today, isOpenRepair(r))) : repairs;

  const data = repairExportRows(picked, locale, session.organization.timezone ?? null);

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
