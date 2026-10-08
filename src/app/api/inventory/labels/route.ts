// POST /api/inventory/labels
//   { ids: uuid[], target: { kind: "sheet", format, start?, frame? } }
//   или прежнее { ids, format: "70x37"|"48x25", start?, frame? }.
//
// Лист QR-наклеек A4 (спек «Инвентарь» § 9, п. 3). Ответ — { url, fileName }: подписанная
// ссылка на PDF в приватном бакете report-exports; ошибки — { error: код }.
// Ленту Brother P-touch здесь НЕ печатаем (решение владельца 07.10): PDF ленты с компьютера
// macOS подгонял под свои размеры AirPrint, QR расплывался. Лента — только картинками для
// приложения Brother (GET /api/inventory/labels/png); тело с target «tape» — 400.
// Создание PDF НИЧЕГО не отмечает: отметка «Наклейки наклеены» — отдельное действие
// (`markLabelsApplied`) после того, как лист действительно напечатан и наклеен.
//
// Порядок как у Nachweis, fail-closed: сессия (401) → право «Инвентарь» (403) →
// наблюдатель без поддержки (403) → параметры (400) → журнал выгрузки (503) → чтение →
// сборка (500) → хранилище (500).
// В наклейку идёт только то, что человек видит по RLS среди вещей фирмы (240): чужой,
// невидимый или списанный id молча отпадает.
import { NextResponse } from "next/server";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { labelFormat } from "@/lib/inventory/label-sheet";
import { parseLabelTarget } from "@/lib/inventory/label-target";
import { renderLabelSheet } from "@/lib/inventory/label-sheet-pdf";
import { loadLabelItems, storeInventoryFile } from "@/lib/inventory/export-rows-server";
import { recordReportExport } from "@/lib/reports/audit-server";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Предел за один лист-заказ: больше тысячи наклеек одним PDF — это ошибка, а не работа. */
const MAX_LABELS = 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!hasModuleAccess(session, "inventory")) return fail(403, "errNoRightsHere");
  if (isObserverWithoutSupport(session)) return fail(403, "rptSupportOnly");

  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const sheet = parseLabelTarget(body);
  if (!body || !sheet || !Array.isArray(body.ids)) return fail(400, "rptErrParams");
  const ids = [...new Set(body.ids.filter((x): x is string => typeof x === "string" && UUID_RE.test(x)))];
  if (!ids.length || ids.length > MAX_LABELS) return fail(400, "rptErrParams");

  const orgId = session.organization.id;
  const logged = await recordReportExport(session, {
    organizationId: orgId,
    entityType: "inventory_labels",
    entityId: orgId,
    report: "inventory_labels",
    details: { format: sheet.format, start: sheet.start, count: ids.length, frame: sheet.frame },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  const company = session.company?.name ?? session.organization.name ?? "";
  let file: Buffer;
  try {
    const items = await loadLabelItems(session, ids);
    if (!items.length) return fail(404, "errRecordGone");
    file = await renderLabelSheet({ items, company, format: sheet.format, start: sheet.start, frame: sheet.frame });
  } catch (e) {
    console.error("[inventory/labels] build:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  const fileName = exportFileName({
    what: "QR-Etiketten",
    subject: labelFormat(sheet.format).caption,
    company: fileCompanyLabel(session),
    date: todayIn(session.organization.timezone),
    ext: "pdf",
  });
  try {
    const url = await storeInventoryFile(orgId, new Uint8Array(file), "application/pdf", "pdf", fileName);
    return NextResponse.json({ url, fileName }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[inventory/labels] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
