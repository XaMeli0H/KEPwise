// Печатный HTML-отчёт «PQ-KEP Bereitschaftsbericht» (Task 2, этап 4): самодостаточный
// документ (обложка → Ampel-статус → Datenblatt-страницы), язык всегда немецкий —
// см. src/lib/report/pqkep-report-html.ts. По умолчанию открывается в браузере
// (печать → PDF через кнопку в документе); ?download=1 отдаёт как файл.
// Доступ — как у /pqkep и /api/pqkep/export: admin или модуль compliance.
import { NextResponse } from "next/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getPqReportData } from "@/lib/report/pqkep-report-data";
import { renderPqKepReportHtml } from "@/lib/report/pqkep-report-html";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "compliance"))
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const data = await getPqReportData(session.organization.id, session.organization.name);
  const html = renderPqKepReportHtml(data);

  const url = new URL(request.url);
  const download = url.searchParams.get("download") === "1";

  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(download
        ? { "Content-Disposition": `attachment; filename="pqkep-bericht-${data.generatedAt}.html"` }
        : {}),
    },
  });
}
