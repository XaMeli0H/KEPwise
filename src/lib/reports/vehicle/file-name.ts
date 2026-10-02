// Имя файла досье машины: «Fahrzeugakte – K-AB 123 – Фирма – 02.10.2026.pdf» (спек 02.10 § 2).
import { exportFileName } from "@/lib/export/file-name";

/**
 * Предмет — номер машины: первая часть subject с цифрой, кроме «№ …» (номер в
 * парке). Номера нет — марка и модель из первой части: «Ford Transit» лучше,
 * чем безликое «vehicle». «Что» — на языке документа (`rptVehicleDossier`),
 * фирма — `fileCompanyLabel(session)`; санитария — в exportFileName.
 */
export function dossierFileName(
  doc: { subject: string },
  format: "pdf" | "xlsx",
  today: string,
  names: { what: string; company: string },
): string {
  const parts = doc.subject.split("·").map((s) => s.trim()).filter(Boolean);
  const plate = parts.find((s) => /\d/.test(s) && !s.startsWith("№")) ?? parts[0] ?? "";
  return exportFileName({ what: names.what, subject: plate, company: names.company, date: today, ext: format });
}
