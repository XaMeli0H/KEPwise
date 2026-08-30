// src/lib/report/marktzugang-report-data.ts — I/O-композер печатной шпаргалки § 6 PostG:
// (orgId, orgName, today) → MarktzugangReportData. Пять секций строго по § 6 (Abs. 1,
// Abs. 2 S. 2 ×2, Abs. 2 S. 1 + Abs. 3, Abs. 4 + Registrierung). Статус/срок каждой
// справки считается тем же кодом, что и readiness.ts (exemptionRoute, isDocRequired,
// nachweisStatus) — цифры шпаргалки и страницы /marktzugang обязаны совпадать.
import type { Headcounts } from "@/lib/marktzugang/headcount";
import { exemptionRoute, isDocRequired } from "@/lib/marktzugang/exemptions";
import type { ExemptionRoute } from "@/lib/marktzugang/exemptions";
import { latestByType, nachweisStatus, nachweisValidUntil } from "@/lib/marktzugang/nachweise";
import type { NachweisStatus } from "@/lib/marktzugang/nachweise";
import { getMaHeadcount, getMaNachweise, getMaProfile, getMarktzugangSummary } from "@/lib/marktzugang/query";
import type { MarktzugangSummary } from "@/lib/marktzugang/query";
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type { MaCompanyProfile, MaDocumentType } from "@/types/database";

export type MarktzugangReportDoc = {
  docType: MaDocumentType;
  label: string;
  issuedOn: string | null;
  validUntil: string | null;
  status: NachweisStatus;
};

export type MarktzugangReportData = {
  generatedAt: string; // YYYY-MM-DD (Stichtag)
  orgName: string;
  profile: MaCompanyProfile | null;
  vehicles: MarktzugangSummary["vehicles"];
  headcount: { counts: Headcounts; unknownCount: number; total: number };
  /** Одна строка на тип справки, в порядке MA_DOCUMENT_TYPES (bnetza первым). */
  documents: MarktzugangReportDoc[];
  exemptionRoute: ExemptionRoute;
};

export async function buildMarktzugangReport(
  orgId: string,
  orgName: string,
  today: string,
): Promise<MarktzugangReportData> {
  const [profile, summary, headcountData, nachweiseData] = await Promise.all([
    getMaProfile(orgId),
    getMarktzugangSummary(orgId),
    getMaHeadcount(orgId, today),
    getMaNachweise(orgId),
  ]);

  const route = exemptionRoute(nachweiseData.documents, today);
  // Заявление уже подано, только если профиль есть и его статус сдвинулся с
  // «не подано» — как в readiness.ts (buildReadinessInput), иначе bnetza-справка
  // молча становится обязательной до подачи заявления.
  const registrationStarted = profile !== null && profile.bnetza_status !== "not_submitted";

  const latestDocs = latestByType(nachweiseData.documents);
  const documents: MarktzugangReportDoc[] = MA_DOCUMENT_TYPES.map((docType) => {
    const required = isDocRequired(docType, route, {
      gueterkraftRequired: nachweiseData.gueterkraftRequired,
      registrationStarted,
    });
    const latest = latestDocs.get(docType) ?? null;
    return {
      docType,
      label: latest?.label ?? "",
      issuedOn: latest?.issued_on ?? null,
      validUntil: latest ? nachweisValidUntil(latest) : null,
      status: nachweisStatus(latest, today, required),
    };
  });

  const total = Object.values(headcountData.counts).reduce((sum, n) => sum + n, 0);

  return {
    generatedAt: today,
    orgName,
    profile,
    vehicles: summary.vehicles,
    headcount: { counts: headcountData.counts, unknownCount: headcountData.unknownCount, total },
    documents,
    exemptionRoute: route,
  };
}
