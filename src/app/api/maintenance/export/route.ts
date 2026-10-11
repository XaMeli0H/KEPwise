import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { getCompanyRepairs } from "@/lib/maintenance/query";
import { isOpenRepair, repairExportHeaders, repairExportRows } from "@/lib/reports/repairs-export";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { REPORT_AUDIT_FAILED } from "@/lib/reports/export-db-server";
import { recordReportExport } from "@/lib/reports/audit-server";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { trackAction } from "@/lib/activity/track-server";
import { REPORT_EXPORTED_ACTION } from "@/lib/activity/event-labels";

// Выгрузка ремонтов — по ФИРМЕ, а не по активной локации (мастерская общая, 246/247).
// Гард, данные и журнал — один и тот же охват, `rights.companyId`:
//  * гард: право «Мастерская» в любой организации фирмы (`workshopPageRights`), как у
//    страницы «Ремонты»; нет права — 403, журнал не пишется;
//  * данные: getCompanyRepairs под правами человека (клиент с RLS по фирме, без сервисного
//    ключа), страницами; живые и отменённые отдельно — отменённые в файле видны, в суммах нулевые;
//  * журнал (append-only, спек досье § 9): строка в журнал ФИРМЫ (головная организация) после
//    успешного чтения и до отдачи файла; активная локация — в деталях. Не записан журнал —
//    файла нет (503). Ошибка чтения — 500, а не пустой файл «ремонтов нет».
export async function GET(req: Request) {
  const format = parseExportFormat(new URL(req.url).searchParams.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!hasOrgContext(session)) return new Response("Forbidden", { status: 403 });
  if (isObserverWithoutSupport(session)) {
    return new Response("Forbidden", { status: 403, headers: { "x-error-code": "rptSupportOnly", "cache-control": "no-store" } });
  }
  const rights = await workshopPageRights(session);
  if (!rights.view) return new Response("Forbidden", { status: 403 });

  const locale = resolveLocale(session.profile?.locale);
  let repairs: Awaited<ReturnType<typeof getCompanyRepairs>>;
  try {
    const [active, cancelled] = await Promise.all([
      getCompanyRepairs(rights.companyId),
      getCompanyRepairs(rights.companyId, { stage: "cancelled" }),
    ]);
    // Новые сверху, как в списке: по дате работы, затем по времени записи.
    repairs = [...active, ...cancelled].sort(
      (a, b) =>
        b.occurred_on.localeCompare(a.occurred_on) ||
        b.recorded_at.localeCompare(a.recorded_at) ||
        a.id.localeCompare(b.id),
    );
  } catch (e) {
    console.error("[maintenance/export] read:", e instanceof Error ? e.message : e);
    return new Response("Export failed", { status: 500, headers: { "cache-control": "no-store" } });
  }

  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const picked = since ? repairs.filter((r) => keepInPdfYear(r.occurred_on, today, isOpenRepair(r))) : repairs;

  const logged = await recordReportExport(session, {
    organizationId: rights.companyId,
    entityType: "organization",
    entityId: rights.companyId,
    report: "maintenance_export",
    details: {
      format,
      locale,
      reader: "user",
      scope: "company",
      activeOrganizationId: session.organization.id,
      rows: picked.length,
      filters: { stages: "all_incl_cancelled", ...(since ? { from: since, to: today, plusOpen: true } : {}) },
    },
  });
  if (!logged) {
    return new Response(t(locale, REPORT_AUDIT_FAILED), {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "x-error-code": REPORT_AUDIT_FAILED, "cache-control": "no-store" },
    });
  }
  await trackAction(session, REPORT_EXPORTED_ACTION, "ok");

  const headers = repairExportHeaders(locale);

  // PDF — текущий год до сегодня плюс все незаконченные ремонты (решение владельца
  // 02.10 и /qa 02.10). Excel и CSV — за всё время.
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
