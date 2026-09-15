// src/app/(app)/marktzugang/report/route.ts — печатная шпаргалка § 6 PostG (Task 12):
// одностраничный HTML для заполнения онлайн-формы Bundesnetzagentur вручную — см.
// src/lib/report/marktzugang-report-html.ts. Заменяет удалённый /pqkep/report.
// Не подаваемый документ (maReportHint), локализуется под язык пользователя.
// Доступ — право compliance или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Не записан журнал — документа нет.
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale } from "@/lib/i18n/messages";
import { buildMarktzugangReport } from "@/lib/report/marktzugang-report-data";
import { renderMarktzugangReportHtml } from "@/lib/report/marktzugang-report-html";
import { beginReportExport } from "@/lib/reports/export-db-server";

export async function GET() {
  const session = await getSessionContext();
  if (!session?.organization) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const start = await beginReportExport(session, { module: "compliance", report: "marktzugang_report", details: { format: "html" } });
  if (!start.ok) return start.response;

  const today = todayIn(session.organization.timezone);
  const locale = resolveLocale(session.profile?.locale);
  const data = await buildMarktzugangReport(start.orgId, session.organization.name, today, start.db);
  const html = renderMarktzugangReportHtml(data, locale);

  return new NextResponse(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
