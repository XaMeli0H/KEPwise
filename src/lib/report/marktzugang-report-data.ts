// src/lib/report/marktzugang-report-data.ts — I/O-композер печатной шпаргалки Marktzugang:
// (orgId, orgName, today) → MarktzugangReportData. Пять секций: Stammdaten, парк,
// занятые, 32 документа листа заказчика, регистрация в Anbieterverzeichnis.
// Статус/срок каждого документа считается тем же кодом, что и readiness.ts
// (isDocRequired, nachweisStatus) — цифры шпаргалки и страницы /marktzugang обязаны совпадать.
import type { Headcounts } from "@/lib/marktzugang/headcount";
import { isDocRequired, latestByType, nachweisStatus, nachweisValidUntil } from "@/lib/marktzugang/nachweise";
import type { NachweisStatus } from "@/lib/marktzugang/nachweise";
import { getMaHeadcount, getMaNachweise, getMaProfile, getMarktzugangSummary } from "@/lib/marktzugang/query";
import type { MarktzugangSummary } from "@/lib/marktzugang/query";
import type { ReportDb } from "@/lib/reports/export-db-server";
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
  /** Одна строка на позицию листа, в порядке бумаги (MA_DOCUMENT_TYPES). */
  documents: MarktzugangReportDoc[];
};

export async function buildMarktzugangReport(
  orgId: string,
  orgName: string,
  today: string,
  db?: ReportDb,
): Promise<MarktzugangReportData> {
  const [profile, summary, headcountData, nachweiseData] = await Promise.all([
    getMaProfile(orgId, db),
    getMarktzugangSummary(orgId, db),
    getMaHeadcount(orgId, today, db),
    getMaNachweise(orgId, db),
  ]);

  // Заявление уже подано, только если профиль есть и его статус сдвинулся с
  // «не подано» — как в readiness.ts (buildReadinessInput), иначе bnetza-справка
  // молча становится обязательной до подачи заявления.
  const registrationStarted = profile !== null && profile.bnetza_status !== "not_submitted";

  const latestDocs = latestByType(nachweiseData.documents);
  const documents: MarktzugangReportDoc[] = MA_DOCUMENT_TYPES.map((docType) => {
    const required = isDocRequired(docType, {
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
  };
}
