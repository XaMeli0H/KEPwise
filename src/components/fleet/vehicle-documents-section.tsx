// src/components/fleet/vehicle-documents-section.tsx
import { addVehicleDocument, updateVehicleDocument, deleteVehicleDocument } from "@/lib/actions/vehicle-documents";
import { documentStatus, DOCUMENT_STATUS_KEY, type DocumentStatus } from "@/lib/personnel/documents";
import { VEHICLE_DOC_KEY } from "@/lib/reports/labels";
import { Input, Label } from "@/components/ui/input";
import { DirectUploadForm } from "@/components/ui/direct-upload-form";
import { VehicleDocTypeFields } from "./doc-type-fields";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { docFileName, docWhat } from "@/lib/export/doc-file-name";
import { DocFacts } from "@/components/ui/doc-facts";
import type { VehicleDocument, VehicleDocumentType } from "@/types/database";
import { DocumentDeleteButton } from "@/components/ui/document-delete-button";

// Подписи типов — общая карта `VEHICLE_DOC_KEY` (та же у плиток ПК и отчётов).
// Страховка в ней остаётся: старые документы могли её застать, пока их не
// убрала миграция. Заводить новые через эту форму уже нельзя — полисы в разделе
// «Страховки».

// Типы, по которым показываем «есть / нет». Гарантия и пакет есть не у всех —
// пунктиром их не просим; всё остальное, что заведено (в т.ч. старые лизинг,
// «контроль бухгалтерии», страховка), рисуется по факту — иначе документ
// пропадал с экрана, как страховка после 091.
const CHECKLIST: VehicleDocumentType[] = ["registration", "tuv_hu"];

const STATUS_BADGE: Record<DocumentStatus, string> = {
  ok: "bg-success/15 text-success",
  expiring: "bg-warning/15 text-warning",
  expired: "bg-danger/15 text-danger",
  no_expiry: "bg-muted text-muted-foreground",
};



export function VehicleDocumentsSection({
  orgId,
  vehicleId,
  fileSubject,
  fileCompany,
  documents,
  fileUrls = {},
  today,
  locale,
  returnTo,
  showList = true,
  showAdd = true,
  canEdit = true,
}: {
  /** Организация — первый сегмент папки скана в бакете (прямая загрузка). */
  orgId: string;
  vehicleId: string;
  /** Предмет в имени файла — номер машины. */
  fileSubject: string;
  /** Фирма в имени файла — `fileCompanyLabel(session)`. */
  fileCompany: string;
  documents: VehicleDocument[];
  /** Подписанные (signed) URL по file_path — для просмотра/скачивания скана. */
  fileUrls?: Record<string, string>;
  today: string;
  locale: Locale;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
  showList?: boolean;
  showAdd?: boolean;
  canEdit?: boolean;
}) {
  // Скан браузер кладёт в бакет сам (DirectUploadForm): сюда приходит только
  // путь `file_path` — у server action лимит тела 2 МБ, а фото и PDF тяжелее.
  const folder = `${orgId}/${vehicleId}/`;

  async function addDoc(formData: FormData) {
    "use server";
    const field = (key: string) => String(formData.get(key) ?? "").trim() || null;
    const docType = String(formData.get("doc_type"));
    await addVehicleDocument({
      vehicle_id: vehicleId,
      doc_type: docType as VehicleDocumentType,
      provider: field("provider"),
      number: field("number"),
      issued_on: field("issued_on"),
      expires_on: field("expires_on"),
      file_path: field("file_path"),
    });
  }

  const byType = new Map<VehicleDocumentType, VehicleDocument[]>();
  for (const d of documents) {
    const list = byType.get(d.doc_type) ?? [];
    list.push(d);
    byType.set(d.doc_type, list);
  }
  const restDocs = [...byType.entries()]
    .filter(([type]) => !CHECKLIST.includes(type))
    .flatMap(([, docs]) => docs);

  const presentRow = (doc: VehicleDocument) => {
    const status = documentStatus(doc.expires_on, today);
    const scanUrl = doc.file_path ? fileUrls[doc.file_path] : undefined;
    return (
      <li key={doc.id} className="rounded-xl border border-border text-sm">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 font-medium">
                <span className="text-success">✓</span>
                {t(locale, VEHICLE_DOC_KEY[doc.doc_type] ?? "otherDoc")}
                {doc.number ? <span className="text-muted-foreground">· {doc.number}</span> : null}
              </p>
              <p className="pl-5 text-xs text-muted-foreground">
                {doc.expires_on ? formatDate(doc.expires_on, null, locale) : t(locale, "docIndefinite")}
                {scanUrl ? " · 📎" : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}>
                {t(locale, DOCUMENT_STATUS_KEY[status])}
              </span>
              <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
            </div>
          </summary>
          {/* Раскрытие — факты и скан; правка отдельно, за карандашом. */}
          <DocFacts
            rows={[
              { label: t(locale, "documentType"), value: t(locale, VEHICLE_DOC_KEY[doc.doc_type] ?? "otherDoc") },
              { label: t(locale, "provider"), value: doc.provider },
              { label: t(locale, "docNumber"), value: doc.number },
              { label: t(locale, "issuedOn"), value: doc.issued_on ? formatDate(doc.issued_on, null, locale) : null },
              {
                label: t(locale, "expiresOn"),
                value: doc.expires_on ? formatDate(doc.expires_on, null, locale) : t(locale, "docIndefinite"),
              },
            ]}
            fileUrl={scanUrl}
            fileName={
              doc.file_path
                ? docFileName({
                    what: docWhat("vehicle", doc.doc_type, doc.file_path),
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
            <DirectUploadForm
              action={async (formData: FormData) => {
                "use server";
                const field = (k: string) => String(formData.get(k) ?? "").trim() || null;
                const docType = String(formData.get("doc_type"));
                await updateVehicleDocument({
                  id: doc.id,
                  vehicle_id: vehicleId,
                  doc_type: docType as VehicleDocumentType,
                  provider: field("provider"),
                  number: field("number"),
                  issued_on: field("issued_on"),
                  expires_on: field("expires_on"),
                  file_path: field("file_path"),
                });
              }}
              folder={folder}
              target="vehicle_document"
              entityId={vehicleId}
              fileId={`file-${doc.id}`}
              fileLabel={t(locale, "docScanLabel")}
              fileHint={scanUrl ? t(locale, "docScanReplaceHint") : t(locale, "docScanHint")}
              submitLabel={t(locale, "save")}
              submitVariant="secondary"
              resetOnSuccess={false}
              className="space-y-2"
            >
              <VehicleDocTypeFields
                idPrefix={`doc-${doc.id}`}
                defaultType={doc.doc_type}
                defaults={doc}
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Input name="issued_on" type="date" defaultValue={doc.issued_on ?? ""} />
                </div>
                <div>
                  <Input name="expires_on" type="date" defaultValue={doc.expires_on ?? ""} />
                  <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "docExpiryHint")}</p>
                </div>
              </div>
            </DirectUploadForm>
            <DocumentDeleteButton
              onDelete={async () => {
                "use server";
                await deleteVehicleDocument({ id: doc.id, vehicle_id: vehicleId });
              }}
            />
          </div>
            ) : undefined}
          />
        </details>
      </li>
    );
  };

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
          <p className="mb-3 text-sm font-semibold">{t(locale, "documents")}</p>
          <ul className="space-y-2">
            {CHECKLIST.map((type) => {
              const docs = byType.get(type) ?? [];
              if (docs.length) return docs.map(presentRow);
              // отсутствует
              return (
                <li
                  key={type}
                  className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    <span>✗</span>
                    {t(locale, VEHICLE_DOC_KEY[type])}
                  </span>
                  <span className="text-xs">{t(locale, "docAbsent")}</span>
                </li>
              );
            })}
            {restDocs.map(presentRow)}
          </ul>
        </>
      )}

      {showAdd && canEdit && (
        <DirectUploadForm
          action={addDoc}
          folder={folder}
          target="vehicle_document"
          entityId={vehicleId}
          fileId="file"
          fileLabel={t(locale, "docScanLabel")}
          fileHint={t(locale, "docScanHint")}
          submitLabel={t(locale, "save")}
          successHref={returnTo}
          className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}
        >
          {showList && (
            <p className="text-xs font-semibold text-muted-foreground">{t(locale, "addDocument")}</p>
          )}
          <VehicleDocTypeFields idPrefix="new-doc" />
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
        </DirectUploadForm>
      )}
    </section>
  );
}
