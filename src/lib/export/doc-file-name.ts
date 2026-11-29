// src/lib/export/doc-file-name.ts — немецкие имена файлов хранимых документов.
//
// «Что» всегда по-немецки (решение владельца №105): имя файла уезжает в почту,
// на флешку и к проверяющему, а рынок и бухгалтерия немецкие. Форма — та же, что
// у выгрузок: «Führerschein – Max Mustermann – Sigma Spedition GmbH – 12.05.2019.pdf»;
// номер документа в имя не кладём (персональные данные в имени файла не нужны).
// Модуль чистый и без словаря: им пользуются серверные страницы.
import { exportFileName } from "@/lib/export/file-name";
import type { DocumentType, VehicleDocumentType } from "@/types/database";

export const EMPLOYEE_DOC_WHAT_DE: Record<DocumentType, string> = {
  contract: "Arbeitsvertrag",
  drivers_license: "Führerschein",
  insurance: "Versicherung",
  other: "Dokument",
};

export const VEHICLE_DOC_WHAT_DE: Record<VehicleDocumentType, string> = {
  registration: "Zulassungsbescheinigung",
  accounting_control: "Buchhaltung",
  insurance: "Versicherung",
  tuv_hu: "HU-TÜV",
  leasing: "Leasingvertrag",
  warranty: "Werksgarantie",
  maintenance_package: "Wartungspaket",
  other: "Dokument",
};

const FALLBACK_WHAT = "Dokument";

/** Расширение объекта хранилища, в нижнем регистре и без точки; нет — пусто. */
function extOf(filePath: string): string {
  const last = filePath.split("/").pop() ?? "";
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(last);
  return m ? m[1].toLowerCase() : "";
}

/**
 * Читаемая часть имени объекта: без префикса `‹метка времени›-‹8 знаков›-` и
 * расширения. Загрузчик заменяет не-ASCII на «_» («F_hrerschein»), поэтому
 * от русского или турецкого имени остаются одни подчёркивания — тогда это не имя.
 */
function readableObjectName(filePath: string): string {
  const last = filePath.split("/").pop() ?? "";
  const base = last
    .replace(/^\d{10,}-(?:[0-9a-f]{8}-)?/, "")
    .replace(/\.[A-Za-z0-9]{1,8}$/, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base.match(/[A-Za-z]/g) ?? []).length >= 3 ? base : FALLBACK_WHAT;
}

/** Немецкое «Что» для документа сотрудника или машины; у «other» — имя самого файла. */
export function docWhat(kind: "employee" | "vehicle", docType: string, filePath: string): string {
  const map: Record<string, string> = kind === "employee" ? EMPLOYEE_DOC_WHAT_DE : VEHICLE_DOC_WHAT_DE;
  const what = map[docType] ?? FALLBACK_WHAT;
  return docType === "other" || what === FALLBACK_WHAT ? readableObjectName(filePath) : what;
}

/** «Что – Предмет – Фирма – Дата.ext»: даты нет — части даты нет. */
export function docFileName(input: {
  what: string;
  subject: string;
  company: string;
  filePath: string;
  issuedOn: string | null;
}): string {
  const ext = extOf(input.filePath);
  const base = { what: input.what, subject: input.subject, company: input.company, ext };
  return exportFileName(input.issuedOn ? { ...base, date: input.issuedOn } : { ...base, undated: true });
}
