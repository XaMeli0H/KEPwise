// src/components/fleet/vehicle-documents-section.tsx
import { addVehicleDocument, updateVehicleDocument, deleteVehicleDocument } from "@/lib/actions/vehicle-documents";
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import { VehicleDocTypeFields } from "./insurance-fields";
import { insuranceFields } from "@/lib/fleet/insurance";
import { t, type Locale } from "@/lib/i18n/messages";
import type { VehicleDocument, VehicleDocumentType } from "@/types/database";

const DOC_TYPE_KEY: Record<VehicleDocumentType, string> = {
  registration: "vdocRegistration",
  accounting_control: "vdocAccounting",
  insurance: "vdocInsurance",
  tuv_hu: "vdocTuvHu",
  leasing: "vdocLeasing",
  other: "otherDoc",
};

// Типы, по которым показываем «есть / нет» (other — только если есть).
const CHECKLIST: VehicleDocumentType[] = [
  "registration",
  "accounting_control",
  "insurance",
  "tuv_hu",
  "leasing",
];

const STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

const STATUS_BADGE: Record<DocumentStatus, string> = {
  ok: "bg-emerald-100 text-emerald-700",
  expiring: "bg-amber-100 text-amber-700",
  expired: "bg-red-100 text-red-700",
  no_expiry: "bg-muted text-muted-foreground",
};


// Короткая строчка под страховкой: вид полиса, франшиза, цена. Раскрывать
// карточку ради этих трёх чисел не нужно — их и спрашивают чаще всего.
const KIND_KEY: Record<string, string> = {
  haftpflicht: "insHaftpflicht",
  teilkasko: "insTeilkasko",
  vollkasko: "insVollkasko",
};

function insuranceSummary(doc: VehicleDocument, locale: Locale): string {
  // Копейки показываем, только если они есть: «500 €», но «89,90 €», а не «89,9 €».
  const euro = (n: number) =>
    `${n.toLocaleString(locale, {
      minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
      maximumFractionDigits: 2,
    })} €`;
  const parts = [
    doc.insurance_kind ? t(locale, KIND_KEY[doc.insurance_kind]) : null,
    doc.deductible != null ? `${t(locale, "deductible").replace(" (€)", "")} ${euro(doc.deductible)}` : null,
    doc.premium != null
      ? `${euro(doc.premium)} ${t(locale, doc.premium_period === "month" ? "perMonth" : "perYear")}`
      : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

export function VehicleDocumentsSection({
  vehicleId,
  documents,
  fileUrls = {},
  today,
  locale,
  showList = true,
  showAdd = true,
  canEdit = true,
}: {
  vehicleId: string;
  documents: VehicleDocument[];
  /** Подписанные (signed) URL по file_path — для просмотра/скачивания скана. */
  fileUrls?: Record<string, string>;
  today: string;
  locale: Locale;
  showList?: boolean;
  showAdd?: boolean;
  canEdit?: boolean;
}) {
  async function addDoc(formData: FormData) {
    "use server";
    const field = (key: string) => String(formData.get(key) ?? "").trim() || null;
    const file = formData.get("file");
    const docType = String(formData.get("doc_type"));
    await addVehicleDocument({
      vehicle_id: vehicleId,
      doc_type: docType as VehicleDocumentType,
      insurance: insuranceFields(docType, {
        insurance_kind: field("insurance_kind"),
        deductible: field("deductible"),
        premium: field("premium"),
        premium_period: field("premium_period"),
      }),
      provider: field("provider"),
      number: field("number"),
      issued_on: field("issued_on"),
      expires_on: field("expires_on"),
      file: file instanceof File ? file : null,
    });
  }

  const byType = new Map<VehicleDocumentType, VehicleDocument[]>();
  for (const d of documents) {
    const list = byType.get(d.doc_type) ?? [];
    list.push(d);
    byType.set(d.doc_type, list);
  }
  const otherDocs = byType.get("other") ?? [];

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
                {t(locale, DOC_TYPE_KEY[doc.doc_type] ?? "otherDoc")}
                {doc.number ? <span className="text-muted-foreground">· {doc.number}</span> : null}
              </p>
              <p className="pl-5 text-xs text-muted-foreground">
                {doc.expires_on ?? t(locale, "docIndefinite")}
              </p>
              {doc.doc_type === "insurance" && insuranceSummary(doc, locale) && (
                <p className="pl-5 text-xs text-muted-foreground">{insuranceSummary(doc, locale)}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {scanUrl && (
                <a
                  href={scanUrl}
                  target="_blank"
                  rel="noopener"
                  className="rounded-lg border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  📎 {t(locale, "docScanView")}
                </a>
              )}
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}>
                {t(locale, STATUS_KEY[status])}
              </span>
              {canEdit && (
                <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
              )}
            </div>
          </summary>
          {canEdit && (
          <div className="space-y-3 border-t border-border p-3">
            <form
              action={async (formData: FormData) => {
                "use server";
                const field = (k: string) => String(formData.get(k) ?? "").trim() || null;
                const file = formData.get("file");
                const docType = String(formData.get("doc_type"));
                await updateVehicleDocument({
                  id: doc.id,
                  vehicle_id: vehicleId,
                  doc_type: docType as VehicleDocumentType,
                  insurance: insuranceFields(docType, {
                    insurance_kind: field("insurance_kind"),
                    deductible: field("deductible"),
                    premium: field("premium"),
                    premium_period: field("premium_period"),
                  }),
                  provider: field("provider"),
                  number: field("number"),
                  issued_on: field("issued_on"),
                  expires_on: field("expires_on"),
                  file: file instanceof File ? file : null,
                });
              }}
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
              <div>
                <Label htmlFor={`file-${doc.id}`}>{t(locale, "docScanLabel")}</Label>
                <input
                  id={`file-${doc.id}`}
                  name="file"
                  type="file"
                  accept="image/*,application/pdf"
                  className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {scanUrl ? t(locale, "docScanReplaceHint") : t(locale, "docScanHint")}
                </p>
              </div>
              <SubmitButton variant="secondary" className="w-full">{t(locale, "save")}</SubmitButton>
            </form>
            <form
              action={async () => {
                "use server";
                await deleteVehicleDocument({ id: doc.id, vehicle_id: vehicleId });
              }}
            >
              <button type="submit" className="text-xs text-muted-foreground hover:text-red-600">
                ✕ {t(locale, "delete")}
              </button>
            </form>
          </div>
          )}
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
                    {t(locale, DOC_TYPE_KEY[type])}
                  </span>
                  <span className="text-xs">{t(locale, "docAbsent")}</span>
                </li>
              );
            })}
            {otherDocs.map(presentRow)}
          </ul>
        </>
      )}

      {showAdd && canEdit && (
        <form action={addDoc} className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}>
          <p className="text-xs font-semibold text-muted-foreground">{t(locale, "addDocument")}</p>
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
          <div>
            <Label htmlFor="file">{t(locale, "docScanLabel")}</Label>
            <input
              id="file"
              name="file"
              type="file"
              accept="image/*,application/pdf"
              className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "docScanHint")}</p>
          </div>
          <SubmitButton className="w-full">
            {t(locale, "save")}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
