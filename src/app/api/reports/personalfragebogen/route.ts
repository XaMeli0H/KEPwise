// GET /api/reports/personalfragebogen?employee=<id>
// Лист Personalfragebogen для Lohnbüro. Вся логика и порядок —
// buildPersonalfragebogenFile; здесь только зависимости. Ответ — { url, fileName }:
// подписанная ссылка на файл в приватном bucket report-exports (10 минут),
// ошибки — { error: код словаря }.
import { getSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordReportExport } from "@/lib/reports/audit-server";
import { findDossierEmployeeOrg, findDossierMembership } from "@/lib/reports/employee/collect-server";
import {
  buildPersonalfragebogenFile,
  collectPersonalfragebogen,
  PfbExportError,
} from "@/lib/reports/personalfragebogen/build-server";
import { renderPersonalfragebogen } from "@/lib/reports/personalfragebogen/document";

// react-pdf и шрифты с диска — только Node.
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "cache-control": "private, no-store" };

export async function GET(request: Request) {
  const session = await getSessionContext();
  const employeeId = new URL(request.url).searchParams.get("employee") ?? "";
  try {
    const file = await buildPersonalfragebogenFile(session, employeeId, {
      adminDb: createAdminClient,
      findEmployeeOrg: findDossierEmployeeOrg,
      findMembership: findDossierMembership,
      collect: collectPersonalfragebogen,
      audit: recordReportExport,
      render: renderPersonalfragebogen,
      now: () => new Date(),
      uuid: () => crypto.randomUUID(),
    });
    return Response.json(file, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof PfbExportError) return Response.json({ error: e.code }, { status: e.status, headers: NO_STORE });
    console.error("[reports/personalfragebogen]", e instanceof Error ? e.message : e);
    return Response.json({ error: "rptErrBuild" }, { status: 500, headers: NO_STORE });
  }
}
