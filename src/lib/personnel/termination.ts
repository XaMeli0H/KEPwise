// Основание ухода сотрудника (146). Чистая логика: ключи словаря наружу.
import { TERMINATION_TYPES, type TerminationType } from "@/types/database";

/** Немецкие термины остаются в скобках во всех языках: так их называет бухгалтерия и Agentur für Arbeit. */
export const TERMINATION_KEY: Record<TerminationType, string> = {
  employer: "terminationEmployer",
  employee: "terminationEmployee",
  mutual_agreement: "terminationMutual",
  internship_end: "terminationInternshipEnd",
};

/**
 * Немецкие термины основания — для строк, которые пишутся в базу на одном языке
 * при любом языке интерфейса (номер скана увольнения). Совпадают с de-словарём —
 * сверяет termination.test.ts; отдельная константа, чтобы не тянуть весь словарь.
 */
export const TERMINATION_DE_TERM: Record<TerminationType, string> = {
  employer: "Kündigung durch AG (Arbeitgeber)",
  employee: "Kündigung durch AN (Arbeitnehmer)",
  mutual_agreement: "Aufhebungsvereinbarung",
  internship_end: "Ende des Praktikums",
};

/** Значение из формы или запроса — только из списка; всё остальное не основание. */
export function isTerminationType(value: unknown): value is TerminationType {
  return typeof value === "string" && (TERMINATION_TYPES as string[]).includes(value);
}
