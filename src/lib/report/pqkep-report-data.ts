// src/lib/report/pqkep-report-data.ts — I/O-композер печатного отчёта PQ-KEP:
// orgId → PqReportData. Готовность считается тем же кодом, что и страница /pqkep
// (buildReadinessInput + computeReadiness) — цифры отчёта и экрана обязаны совпадать.
import { latestByTypeAndLabel, nachweisStatus, nachweisValidUntil } from "@/lib/pqkep/nachweise";
import type { NachweisStatus } from "@/lib/pqkep/nachweise";
import {
  getAusweisNoticeCoverage,
  getPqKepSummary,
  getPqNachweise,
  getPqProfile,
  getPqYearData,
} from "@/lib/pqkep/query";
import type { PqKepSummary, PqYearData } from "@/lib/pqkep/query";
import { buildReadinessInput, computeReadiness } from "@/lib/pqkep/readiness";
import type { Readiness } from "@/lib/pqkep/readiness";
import { PQ_DOCUMENT_TYPES } from "@/types/database";
import type { PqCompanyProfile, PqDocumentType } from "@/types/database";

export type PqReportData = {
  generatedAt: string; // YYYY-MM-DD (Stichtag)
  orgName: string;
  profile: PqCompanyProfile | null;
  readiness: Readiness; // computeReadiness — как на /pqkep (собрано тем же кодом)
  nachweise: {
    docType: PqDocumentType;
    status: NachweisStatus;
    label: string; // '' для одиночных (несколько label — только Krankenkasse)
    issuedOn: string | null;
    validUntil: string | null; // nachweisValidUntil
  }[]; // по одной записи на (тип, label); порядок PQ_DOCUMENT_TYPES
  driversMissing: { name: string; reason: "missing" | "expired" }[];
  summary: PqKepSummary;
  yearData: PqYearData;
  /** Покрытие письменных уведомлений § 2a SchwarzArbG (getAusweisNoticeCoverage).
   * Опционально в типе — рендер заметки в pqkep-report-html пропускается, если
   * поле отсутствует; композер ниже всегда его заполняет. */
  noticesCoverage?: { notified: number; drivers: number };
};

export async function getPqReportData(orgId: string, orgName: string): Promise<PqReportData> {
  const generatedAt = new Date().toISOString().slice(0, 10);
  const [summary, yearData, nachweiseData, profile, noticesCoverage] = await Promise.all([
    getPqKepSummary(orgId),
    getPqYearData(orgId),
    getPqNachweise(orgId),
    getPqProfile(orgId),
    getAusweisNoticeCoverage(orgId),
  ]);

  const readiness = computeReadiness(
    buildReadinessInput({ summary, yearData, nachweiseData, profile, today: generatedAt }, noticesCoverage),
  );

  // Плоский список для Ampel-таблицы: ровно одна строка на (тип, label);
  // тип без записей даёт одну строку missing/not_required с пустыми датами.
  const latestDocs = latestByTypeAndLabel(nachweiseData.documents);
  const nachweise: PqReportData["nachweise"] = [];
  for (const docType of PQ_DOCUMENT_TYPES) {
    const required = docType === "gueterkraft_lizenz" ? nachweiseData.gueterkraftRequired : true;
    const entries = [...latestDocs.values()].filter((d) => d.doc_type === docType);
    if (entries.length === 0) {
      nachweise.push({
        docType,
        status: nachweisStatus(null, generatedAt, required),
        label: "",
        issuedOn: null,
        validUntil: null,
      });
      continue;
    }
    for (const d of entries) {
      nachweise.push({
        docType,
        status: nachweisStatus(d, generatedAt, required),
        label: d.label ?? "",
        issuedOn: d.issued_on,
        validUntil: nachweisValidUntil(d),
      });
    }
  }

  return {
    generatedAt,
    orgName,
    profile,
    readiness,
    nachweise,
    driversMissing: summary.drivers.missing.map(({ name, reason }) => ({ name, reason })),
    summary,
    yearData,
    noticesCoverage,
  };
}
