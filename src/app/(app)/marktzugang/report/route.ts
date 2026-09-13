// src/app/(app)/marktzugang/report/route.ts — печатная шпаргалка § 6 PostG (Task 12):
// одностраничный HTML для заполнения онлайн-формы Bundesnetzagentur вручную — см.
// src/lib/report/marktzugang-report-html.ts. Заменяет удалённый /pqkep/report.
// Не подаваемый документ (maReportHint), локализуется под язык пользователя.
// Доступ — как у /marktzugang: admin или модуль compliance.
import { NextResponse } from "next/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale } from "@/lib/i18n/messages";
import { buildMarktzugangReport } from "@/lib/report/marktzugang-report-data";
import { renderMarktzugangReportHtml } from "@/lib/report/marktzugang-report-html";

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "compliance"))
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const today = todayIn(session.organization.timezone);
  const locale = resolveLocale(session.profile?.locale);
  const data = await buildMarktzugangReport(session.organization.id, session.organization.name, today);
  const html = renderMarktzugangReportHtml(data, locale);

  return new NextResponse(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
