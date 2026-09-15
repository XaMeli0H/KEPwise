// Раздел «Документы и сроки» (спек § 6.3, § 7). Документ — состояние: попадает, если
// срок его действия пересекает период. Статус — по дате на конец периода общим
// правилом documentStatus, а не по полю. Файл не вшивается — только отметка.
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import type { ReportSection } from "@/lib/reports/document";
import { VEHICLE_DOC_KEY } from "@/lib/reports/labels";
import { asOfDate, stateIntersects } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

// Те же ключи, что у карточки машины (vehicle-documents-section.tsx).
const DOC_STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

export const docTypeText = (ctx: BuildContext, docType: string) => ctx.tr(VEHICLE_DOC_KEY[docType] ?? "otherDoc");

export function buildDocuments(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("documents", ctx);
  const order = Object.keys(VEHICLE_DOC_KEY);
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length);
  const docs = data.documents
    .filter((d) => stateIntersects(d.issued_on, d.expires_on, params.period))
    .sort((a, b) => rank(a.doc_type) - rank(b.doc_type) || (a.issued_on ?? "").localeCompare(b.issued_on ?? ""));
  const reason = emptyReason(data.documents.length, docs.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  const asOf = asOfDate(params.period, ctx.today);
  section.blocks = [{
    kind: "table",
    columns: ["rptColDocType", "rptColNumber", "rptColIssued", "rptColExpires", "rptColStatus", "rptColFile"].map((k) => ctx.tr(k)),
    rows: docs.map((d) => [
      docTypeText(ctx, d.doc_type),
      d.number || "—",
      ctx.date(d.issued_on),
      ctx.date(d.expires_on),
      ctx.tr(DOC_STATUS_KEY[documentStatus(d.expires_on, asOf)]),
      d.file_path ? ctx.tr("rptFileAttached") : "—",
    ]),
  }];
  return section;
}
