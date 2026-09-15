// Строка employee_documents — одна сборка для ручного добавления документа и
// для скана при увольнении. Чистая логика: без клиента базы и без сессии.
import { t } from "@/lib/i18n/messages";
import type { DocumentType, TerminationType } from "@/types/database";
import { TERMINATION_KEY, isTerminationType } from "./termination";

export type EmployeeDocumentInput = {
  doc_type: DocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  file_path?: string | null;
  retention_until?: string | null;
};

/** Полная строка для insert: все колонки явно, пропущенное — null. */
export function employeeDocumentRow(orgId: string, employeeId: string, input: EmployeeDocumentInput) {
  return {
    organization_id: orgId,
    employee_id: employeeId,
    doc_type: input.doc_type,
    provider: input.provider ?? null,
    number: input.number ?? null,
    issued_on: input.issued_on ?? null,
    expires_on: input.expires_on ?? null,
    file_path: input.file_path ?? null,
    retention_until: input.retention_until ?? null,
  };
}

/**
 * Скан при увольнении — документ «Прочее». В номер кладём немецкий термин
 * основания: список документов показывает только тип и номер, и строка читается
 * «Прочее · Kündigung durch AG» на любом языке — так её называет бухгалтерия.
 */
export function dismissalScanInput(
  type: TerminationType | null | undefined,
  dismissedOn: string,
  filePath: string,
): EmployeeDocumentInput {
  return {
    doc_type: "other",
    number: isTerminationType(type) ? t("de", TERMINATION_KEY[type]) : null,
    issued_on: dismissedOn,
    file_path: filePath,
  };
}
