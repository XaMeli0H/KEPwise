// src/components/personnel/documents-section.tsx
import { addEmployeeDocument, updateEmployeeDocument, deleteEmployeeDocument } from "@/lib/actions/personnel";
import { LeaveForm } from "@/components/layout/leave-form";
import { ActionError } from "@/lib/actions/action-error";
import { setEmployeeDetails } from "@/lib/actions/employees";
import { LicenceDocFields } from "@/components/personnel/licence-doc-fields";
import { DocumentFileField } from "@/components/personnel/document-file-field";
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { docFileName, docWhat } from "@/lib/export/doc-file-name";
import { DocFacts } from "@/components/ui/doc-facts";
import type { DocumentType, EmployeeDocument } from "@/types/database";
import { DocumentDeleteButton } from "@/components/ui/document-delete-button";

const STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

const DOC_TYPE_KEY: Record<DocumentType, string> = {
  contract: "contractDoc",
  drivers_license: "licenseDoc",
  insurance: "insuranceDoc",
  other: "otherDoc",
};

const STATUS_BADGE: Record<DocumentStatus, string> = {
  ok: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  expiring: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
  expired: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300",
  no_expiry: "bg-muted text-muted-foreground",
};

/** Чего у человека «нет» — пунктиром. Только то, что положено каждому. */
const EXPECTED: DocumentType[] = ["contract", "drivers_license"];

/**
 * Категории из формы — только когда документ действительно удостоверение.
 *
 * Иначе сохранение любого другого документа стирало бы права: полей в форме
 * нет, `getAll` возвращает пустой список, и он выглядит как «снял все галочки».
 * Такую потерю никто не заметит до дня, когда водителя надо ставить на тур.
 *
 * Функция лежит на уровне модуля, а не внутри компонента, СПЕЦИАЛЬНО: серверное
 * действие в разметке замыкает всё, что видит вокруг себя, и функцию из
 * замыкания React передать клиенту не может — страница падает уже в рантайме,
 * сборка этого не ловит.
 */
async function saveLicence(employeeId: string, formData: FormData, docType: DocumentType) {
  if (docType !== "drivers_license") return;
  await setEmployeeDetails({
    employee_id: employeeId,
    licence_categories: formData.getAll("licence_categories").map(String),
    licence_country: String(formData.get("licence_country") ?? "").trim() || null,
  });
}

/** Файл ещё летит в Storage — форму не отпускаем, иначе скан потеряется. */
function assertFileSettled(formData: FormData) {
  if (String(formData.get("file_uploading") ?? "") === "1") {
    throw new ActionError("docFileUploadingBlock");
  }
}

export function DocumentsSection({
  employeeId,
  orgId,
  fileSubject,
  fileCompany,
  documents,
  fileUrls = {},
  today,
  locale,
  licenceCategories = [],
  licenceCountry = null,
  defaultType = "contract",
  returnTo,
  showList = true,
  showAdd = true,
  canEdit = true,
}: {
  employeeId: string;
  /** Для пути файла в бакете: <org>/employees/<id>/… */
  orgId: string;
  /** Предмет в имени файла — ФИО сотрудника. */
  fileSubject: string;
  /** Фирма в имени файла — `fileCompanyLabel(session)`. */
  fileCompany: string;
  documents: EmployeeDocument[];
  /** Подписанные ссылки по file_path — «Открыть» у документа с файлом. */
  fileUrls?: Record<string, string>;
  today: string;
  locale: Locale;
  /** Категории и страна — данные человека, форма документа их только спрашивает. */
  licenceCategories?: string[];
  licenceCountry?: string | null;
  /** Тип, с которого открывается форма добавления. */
  defaultType?: DocumentType;
  /**
   * Куда уйти после записи. Задан, когда форма открыта отдельным экраном:
   * человек нажал «Сохранить» — значит, он закончил, и место документа теперь
   * в списке, а не в пустой форме.
   */
  returnTo?: string;
  showList?: boolean;
  showAdd?: boolean;
  canEdit?: boolean;
}) {
  async function addDoc(formData: FormData) {
    "use server";
    assertFileSettled(formData);
    // Trimmed-or-null: blank/whitespace optional fields become null.
    const field = (key: string) => String(formData.get(key) ?? "").trim() || null;
    const docType = String(formData.get("doc_type")) as DocumentType;
    await addEmployeeDocument({
      employee_id: employeeId,
      doc_type: docType,
      number: field("number"),
      issued_on: field("issued_on"),
      expires_on: field("expires_on"),
      file_path: field("file_path"),
    });
    await saveLicence(employeeId, formData, docType);
    // Не redirect(returnTo) (17.10): в server action он — push, и под карточкой оставалась
    // форма, «Назад» с карточки открывал её снова. Экран закрывает `LeaveForm` шагом назад.
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <p className="mb-3 text-sm font-semibold">{t(locale, "documents")}</p>

      <ul className="space-y-2">
        {/* Как у машины: чего нет — так и сказано, с названием документа.
            Прочерк не отличал «не заведено» от «не показываем». */}
        {EXPECTED
          .filter((type) => !documents.some((d) => d.doc_type === type))
          .map((type) => (
            <li
              key={`absent-${type}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground"
            >
              <span className="flex items-center gap-1.5">
                <span>✗</span>
                {t(locale, DOC_TYPE_KEY[type])}
              </span>
              <span className="text-xs">{t(locale, "docAbsent")}</span>
            </li>
          ))}
        {documents.map((doc) => {
          const status = documentStatus(doc.expires_on, today);
          const fileUrl = doc.file_path ? fileUrls[doc.file_path] : undefined;
          return (
            <li key={doc.id} className="rounded-xl border border-border text-sm">
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {t(locale, DOC_TYPE_KEY[doc.doc_type] ?? "otherDoc")}
                      {doc.number ? <span className="text-muted-foreground"> · {doc.number}</span> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {doc.expires_on ? formatDate(doc.expires_on, null, locale) : t(locale, "noExpiry")}
                      {fileUrl ? " · 📎" : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}>
                      {t(locale, STATUS_KEY[status])}
                    </span>
                    <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
                  </div>
                </summary>
                {/* Раскрытие — факты и файл; правка отдельно, за карандашом. */}
                <DocFacts
                  rows={[
                    { label: t(locale, "documentType"), value: t(locale, DOC_TYPE_KEY[doc.doc_type] ?? "otherDoc") },
                    { label: t(locale, "docNumber"), value: doc.number },
                    { label: t(locale, "issuedOn"), value: doc.issued_on ? formatDate(doc.issued_on, null, locale) : null },
                    {
                      label: t(locale, "expiresOn"),
                      value: doc.expires_on ? formatDate(doc.expires_on, null, locale) : t(locale, "noExpiry"),
                    },
                    ...(doc.doc_type === "drivers_license"
                      ? [
                          { label: t(locale, "licenceCategories"), value: licenceCategories.join(", ") },
                          { label: t(locale, "licenceCountry"), value: licenceCountry },
                        ]
                      : []),
                  ]}
                  fileUrl={fileUrl}
                  fileName={
                    doc.file_path
                      ? docFileName({
                          what: docWhat("employee", doc.doc_type, doc.file_path),
                          subject: fileSubject,
                          company: fileCompany,
                          filePath: doc.file_path,
                          issuedOn: doc.issued_on,
                        })
                      : undefined
                  }
                  openLabel={t(locale, "docOpenDocument")}
                  noFileLabel={t(locale, "docNoFile")}
                  editLabel={t(locale, "edit")}
                  edit={canEdit ? (
                <div className="space-y-3">
                  <form
                    action={async (formData: FormData) => {
                      "use server";
                      assertFileSettled(formData);
                      const field = (k: string) => String(formData.get(k) ?? "").trim() || null;
                      const docType = String(formData.get("doc_type")) as DocumentType;
                      await updateEmployeeDocument({
                        id: doc.id,
                        employee_id: employeeId,
                        doc_type: docType,
                        number: field("number"),
                        issued_on: field("issued_on"),
                        expires_on: field("expires_on"),
                        // Пустой путь при правке — «файл не менял», не «убрать файл».
                        file_path: field("file_path") ?? undefined,
                      });
                      await saveLicence(employeeId, formData, docType);
                    }}
                    className="space-y-2"
                  >
                    <LicenceDocFields
                      defaultType={doc.doc_type}
                      categories={licenceCategories}
                      country={licenceCountry}
                    />
                    <Input name="number" defaultValue={doc.number ?? ""} placeholder={t(locale, "docNumber")} />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Input name="issued_on" type="date" defaultValue={doc.issued_on ?? ""} />
                      </div>
                      <div>
                        <Input name="expires_on" type="date" defaultValue={doc.expires_on ?? ""} />
                        <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "docExpiryHint")}</p>
                      </div>
                    </div>
                    <DocumentFileField orgId={orgId} employeeId={employeeId} currentPath={doc.file_path} id={`doc_file_${doc.id}`} />
                    <SubmitButton variant="secondary" className="w-full">{t(locale, "save")}</SubmitButton>
                  </form>
                  <DocumentDeleteButton
                    onDelete={async () => {
                      "use server";
                      await deleteEmployeeDocument({ id: doc.id, employee_id: employeeId });
                    }}
                  />
                </div>
                  ) : undefined}
                />
              </details>
            </li>
          );
        })}
      </ul>
        </>
      )}

      {showAdd && canEdit && (
      <LeaveForm action={addDoc} back={returnTo} className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}>
        {/* Подпись — только под списком: на отдельном экране заголовок в шапке. */}
        {showList && (
          <p className="text-xs font-semibold text-muted-foreground">
            {t(locale, "addDocument")}
          </p>
        )}
        <LicenceDocFields
          defaultType={defaultType}
          categories={licenceCategories}
          country={licenceCountry}
          id="doc_type"
        />
        <div>
          <Label htmlFor="number">{t(locale, "docNumber")}</Label>
          <Input id="number" name="number" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="issued_on">{t(locale, "issuedOn")}</Label>
            <Input id="issued_on" name="issued_on" type="date" />
          </div>
          <div>
            <Label htmlFor="expires_on">{t(locale, "expiresOn")}</Label>
            <Input id="expires_on" name="expires_on" type="date" />
            <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "docExpiryHint")}</p>
          </div>
        </div>
        <DocumentFileField orgId={orgId} employeeId={employeeId} />
        <SubmitButton className="w-full">
          {t(locale, "save")}
        </SubmitButton>
      </LeaveForm>
      )}
    </section>
  );
}
