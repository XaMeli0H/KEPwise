import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { getCompanyRepairs } from "@/lib/maintenance/query";
import { isOpenRepair, repairExportHeaders, repairExportRows } from "@/lib/reports/repairs-export";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { exportInline, keepInPdfYear, parseExportFormat, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { REPORT_AUDIT_FAILED } from "@/lib/reports/export-db-server";
import { recordReportExport } from "@/lib/reports/audit-server";
import { canExportReports, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readRepairsForOrgs } from "@/lib/reports/repairs-export-server";
import { trackAction } from "@/lib/activity/track-server";
import { REPORT_EXPORTED_ACTION } from "@/lib/activity/event-labels";

// Выгрузка ремонтов. Два основания допуска — как до перехода на фирму, и оба остаются:
//  1. «Мастерская» (в любой организации фирмы, `workshopPageRights`) -> ВСЯ фирма, чтение под
//     правами человека (клиент с RLS по фирме, без сервисного ключа). Приоритетное основание.
//  2. «Отчёты» (`canExportReports`) -> организации из охвата отчётов человека
//     (`reportOrgIdsForUser`, как у досье машины), чтение сервисным читателем с явным фильтром
//     `organization_id in (...)` (`readRepairsForOrgs`) — запроса без фильтра нет.
//  Ни того ни другого — 403 с кодом `x-error-code`.
// Гард, данные и журнал — один охват. Журнал (append-only, спек досье § 9) пишется после
// успешного чтения и до отдачи файла: основание (`basis`) и реальный охват (фирма или список
// организаций) в деталях; не записан — файла нет (503). Ошибка чтения — 500, не пустой файл.
function fail(status: number, code: string): Response {
  return new Response(code, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "x-error-code": code, "cache-control": "no-store" },
  });
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const format = parseExportFormat(params.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!hasOrgContext(session)) return fail(403, "rptErrNoRepairsRight");
  if (isObserverWithoutSupport(session)) return fail(403, "rptSupportOnly");

  let basis: "workshop" | "reports";
  let companyId: string | null = null;
  let orgIds: string[] = [];
  let repairs: Awaited<ReturnType<typeof getCompanyRepairs>>;
  try {
    const rights = await workshopPageRights(session);
    if (rights.view) {
      basis = "workshop";
      companyId = rights.companyId;
      const [active, cancelled] = await Promise.all([
        getCompanyRepairs(rights.companyId),
        getCompanyRepairs(rights.companyId, { stage: "cancelled" }),
      ]);
      repairs = [...active, ...cancelled];
    } else if (canExportReports(session)) {
      basis = "reports";
      const admin = createAdminClient();
      orgIds = await reportOrgIdsForUser(admin, session);
      if (orgIds.length === 0) return fail(403, "rptErrNoRight");
      repairs = await readRepairsForOrgs(admin, orgIds);
    } else {
      return fail(403, "rptErrNoRepairsRight");
    }
  } catch (e) {
    console.error("[maintenance/export] read:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }
  const locale = resolveLocale(session.profile?.locale);
  // Новые сверху, как в списке: по дате работы, затем по времени записи.
  repairs = [...repairs].sort(
    (a, b) =>
      b.occurred_on.localeCompare(a.occurred_on) ||
      b.recorded_at.localeCompare(a.recorded_at) ||
      a.id.localeCompare(b.id),
  );

  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const picked = since ? repairs.filter((r) => keepInPdfYear(r.occurred_on, today, isOpenRepair(r))) : repairs;

  const details = {
    format,
    locale,
    reader: basis === "workshop" ? "user" : "service",
    basis,
    scope: basis === "workshop" ? "company" : "organizations",
    ...(basis === "workshop" ? { companyId } : { organizationIds: orgIds }),
    activeOrganizationId: session.organization.id,
    rows: picked.length,
    filters: { stages: "all_incl_cancelled", ...(since ? { from: since, to: today, plusOpen: true } : {}) },
  };
  const event = (organizationId: string) => ({
    organizationId,
    entityType: "organization" as const,
    entityId: organizationId,
    report: "maintenance_export",
    details,
  });
  const logged = await recordReportExport(session, basis === "workshop" ? event(companyId!) : orgIds.map(event));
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
    inline: exportInline(params, format),
    file: {
      what: t(locale, "rptRepairsExport"),
      company: fileCompanyLabel(session),
      // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
      ...(since ? { period: { from: since, to: today } } : { date: today }),
    },
    locale,
  });
}
