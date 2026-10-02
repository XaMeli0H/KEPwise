// Имя файла досье сотрудника: «Mitarbeiterakte – George Radu – Фирма – 02.10.2026.pdf» (спек 02.10 § 2).
import { exportFileName } from "@/lib/export/file-name";

/**
 * Предмет — ФИО: первая часть subject (табельный номер после «·» отбрасывается).
 * Кириллица и диакритика с 02.10 остаются: «Пётр Иванов» больше не становится
 * «employee» — UTF-8 идёт в filename*, ASCII-замена — старым клиентам.
 */
export function employeeDossierFileName(
  doc: { subject: string },
  format: "pdf" | "xlsx",
  today: string,
  names: { what: string; company: string },
): string {
  const person = doc.subject.split("·")[0]?.trim() ?? "";
  return exportFileName({ what: names.what, subject: person, company: names.company, date: today, ext: format });
}
