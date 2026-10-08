// GET /api/inventory/export?format=xlsx|pdf&fy=2026
//
// Inventarverzeichnis für den Steuerberater (спек «Инвентарь» § 9, п. 2). Ответ —
// { url, fileName }: подписанная ссылка на файл в приватном бакете report-exports;
// ошибки — { error: код }. Документ всегда немецкий (его читает Steuerberater).
//
// Порядок неизменен и fail-closed, как у Nachweis:
//   сессия (401) → право «Инвентарь» (403) → параметры (400) → журнал выгрузки
//   (503: ни файла, ни ссылки) → чтение → сборка (500) → хранилище и ссылка (500).
// Журнал ДО чтения и сборки: незаписанная выгрузка не оставляет файла нигде.
//
// Инвентарь общий на фирму (240): какие места вошли, решает RLS по местам (читается
// пользовательским клиентом), а шапка файла называет места-локации без доступа
// («ohne Zugriff») — выгрузка не может молча оказаться неполной. Журнал и файл — на
// активной локации, как у остальных выгрузок; фирма — в деталях журнала.
import { NextResponse } from "next/server";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { defaultFiscalYear, exportSections } from "@/lib/inventory/export-rows";
import { buildInventoryDocument, type ExportDocLabels } from "@/lib/inventory/export-rows-document";
import { loadInventoryExport, storeInventoryFile } from "@/lib/inventory/export-rows-server";
import { INV_CATEGORY_KEY, INV_DISPOSAL_KEY, INV_UNIT_KEY } from "@/lib/inventory/labels";
import { inventoryOrgId } from "@/lib/inventory/org";
import { recordReportExport } from "@/lib/reports/audit-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { renderXlsx } from "@/lib/reports/render/xlsx";

export const runtime = "nodejs";
export const maxDuration = 120;

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!hasModuleAccess(session, "inventory")) return fail(403, "errNoRightsHere");
  // Наблюдатель провайдера без сессии поддержки смотрит экраны, но файлом данные не выносит.
  if (isObserverWithoutSupport(session)) return fail(403, "rptSupportOnly");

  const today = todayIn(session.organization.timezone);
  const params = new URL(request.url).searchParams;
  const rawFormat = params.get("format");
  const format = rawFormat === "pdf" ? "pdf" : rawFormat === null || rawFormat === "xlsx" ? "xlsx" : null;
  if (!format) return fail(400, "rptErrParams");
  const rawFy = params.get("fy");
  const thisYear = Number(today.slice(0, 4));
  const fiscalYear = rawFy == null || rawFy === "" ? defaultFiscalYear(today) : /^\d{4}$/.test(rawFy) ? Number(rawFy) : NaN;
  // Не раньше 2000 и не позже следующего года: безобидные границы, чтобы мусор не дошёл до запроса.
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > thisYear + 1) return fail(400, "rptErrParams");

  const orgId = session.organization.id;
  const logged = await recordReportExport(session, {
    organizationId: orgId,
    entityType: "inventory_register",
    entityId: orgId,
    report: "inventory_register",
    details: { format, fiscal_year: fiscalYear, company_id: inventoryOrgId(session) },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  let file: Buffer;
  try {
    const data = await loadInventoryExport(session, fiscalYear);
    const sections = exportSections(data.items, data.disposals, fiscalYear, data.locations);
    const labels: ExportDocLabels = {
      category: (c) => t("de", INV_CATEGORY_KEY[c]),
      unit: (u) => t("de", INV_UNIT_KEY[u]),
      reason: (r) => t("de", INV_DISPOSAL_KEY[r]),
    };
    const doc = buildInventoryDocument(sections, {
      company: session.company?.name ?? session.organization.name ?? "",
      today,
      labels,
      compact: format === "pdf",
    });
    file = format === "pdf" ? await renderPdf(doc, {}) : await renderXlsx(doc);
  } catch (e) {
    console.error("[inventory/export] build:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  const fileName = exportFileName({
    what: "Inventarverzeichnis",
    subject: `Geschäftsjahr ${fiscalYear}`,
    company: fileCompanyLabel(session),
    date: today,
    ext: format,
  });
  try {
    const url = await storeInventoryFile(
      orgId,
      new Uint8Array(file),
      format === "pdf" ? "application/pdf" : XLSX_MIME,
      format,
      fileName,
    );
    return NextResponse.json({ url, fileName, today }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[inventory/export] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
