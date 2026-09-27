// GET /api/reports/vehicle-dossier?vehicle=&from=&to=&locale=&format=&attachments=&names=&sections=
// Досье машины (спек § 8–11). Вся логика и порядок — exportVehicleDossier; здесь только
// зависимости. Ответ — { url, fileName }: подписанная ссылка на файл в приватном
// bucket report-exports (10 минут), ошибки — { error: код }.
import { getSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { trackAction } from "@/lib/activity/track-server";
import { recordReportExport } from "@/lib/reports/audit-server";
import { collectVehicleDossier } from "@/lib/reports/vehicle/collect-server";
import { loadDossierImages } from "@/lib/reports/vehicle/attachments-server";
import { vehicleDossierRights } from "@/lib/reports/vehicle/rights-server";
import { exportVehicleDossier } from "@/lib/reports/vehicle/export-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { renderXlsx } from "@/lib/reports/render/xlsx";

// react-pdf, sharp и шрифты с диска — только Node. До 200 фото рендерятся секунды.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  const session = await getSessionContext();
  return exportVehicleDossier(session, new URL(request.url).searchParams, {
    adminDb: createAdminClient,
    reportOrgIds: reportOrgIdsForUser,
    collect: collectVehicleDossier,
    incidentsRights: vehicleDossierRights,
    loadImages: loadDossierImages,
    audit: recordReportExport,
    track: trackAction,
    renderPdf,
    renderXlsx,
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  });
}
