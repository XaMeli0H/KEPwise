// Раздел «Документы и сроки» сотрудника. Документ — СОСТОЯНИЕ: попадает, если срок его
// действия пересекает период. Статус — по дате на конец периода общим правилом
// `documentStatus`, а не по полю: хранимый статус однажды разойдётся с датой.
// Файл не вшивается — только отметка, что он в программе есть.
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import type { ReportSection } from "@/lib/reports/document";
import { asOfDate, stateIntersects } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import { EMPLOYEE_DOC_KEY } from "./labels";
import type { DocumentRow, EmployeeDossierData } from "./data";
import type { EmployeeDossierParams } from "./params";

// Те же ключи, что у карточки сотрудника (documents-section.tsx).
const DOC_STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

export const docTypeText = (ctx: BuildContext, docType: string) => ctx.tr(EMPLOYEE_DOC_KEY[docType as keyof typeof EMPLOYEE_DOC_KEY] ?? "otherDoc");

export function documentsInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams): DocumentRow[] {
  const order = Object.keys(EMPLOYEE_DOC_KEY);
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length);
  return data.documents
    .filter((d) => stateIntersects(d.issued_on, d.expires_on, params.period))
    .sort((a, b) => rank(a.doc_type) - rank(b.doc_type) || (a.issued_on ?? "").localeCompare(b.issued_on ?? ""));
}

export function buildDocuments(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("documents", ctx);
  const docs = documentsInPeriod(data, params);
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
