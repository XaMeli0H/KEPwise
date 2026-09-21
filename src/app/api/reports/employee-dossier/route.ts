// GET /api/reports/employee-dossier?employee=&from=&to=&locale=&format=&names=&sections=
// Досье сотрудника. Вся логика и порядок — exportEmployeeDossier; здесь только
// зависимости. Ответ — { url, fileName }: подписанная ссылка на файл в приватном
// bucket report-exports (10 минут), ошибки — { error: код }.
import { getSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { trackAction } from "@/lib/activity/track-server";
import { recordReportExport } from "@/lib/reports/audit-server";
import { collectEmployeeDossier } from "@/lib/reports/employee/collect-server";
import { exportEmployeeDossier } from "@/lib/reports/employee/export-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { renderXlsx } from "@/lib/reports/render/xlsx";

// react-pdf и шрифты с диска — только Node.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  const session = await getSessionContext();
  return exportEmployeeDossier(session, new URL(request.url).searchParams, {
    adminDb: createAdminClient,
    reportOrgIds: reportOrgIdsForUser,
    collect: collectEmployeeDossier,
    audit: recordReportExport,
    track: trackAction,
    renderPdf,
    renderXlsx,
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  });
}
