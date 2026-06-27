// src/components/fleet/vehicle-documents-section.tsx
import { addVehicleDocument, updateVehicleDocument, deleteVehicleDocument } from "@/lib/actions/vehicle-documents";
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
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

export function VehicleDocumentsSection({
  vehicleId,
  documents,
  today,
  locale,
  showList = true,
  showAdd = true,
}: {
  vehicleId: string;
  documents: VehicleDocument[];
  today: string;
  locale: Locale;
  showList?: boolean;
  showAdd?: boolean;
}) {
  async function addDoc(formData: FormData) {
    "use server";
    const field = (key: string) => String(formData.get(key) ?? "").trim() || null;
    await addVehicleDocument({
      vehicle_id: vehicleId,
      doc_type: String(formData.get("doc_type")) as VehicleDocumentType,
      provider: field("provider"),
      number: field("number"),
      issued_on: field("issued_on"),
      expires_on: formData.get("no_expiry") === "on" ? null : field("expires_on"),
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
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}>
                {t(locale, STATUS_KEY[status])}
              </span>
              <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
            </div>
          </summary>
          <div className="space-y-3 border-t border-border p-3">
            <form
              action={async (formData: FormData) => {
                "use server";
                const field = (k: string) => String(formData.get(k) ?? "").trim() || null;
                await updateVehicleDocument({
                  id: doc.id,
                  vehicle_id: vehicleId,
                  doc_type: String(formData.get("doc_type")) as VehicleDocumentType,
                  provider: field("provider"),
                  number: field("number"),
                  issued_on: field("issued_on"),
                  expires_on: formData.get("no_expiry") === "on" ? null : field("expires_on"),
                });
              }}
              className="space-y-2"
            >
              <Select name="doc_type" defaultValue={doc.doc_type}>
                <option value="registration">{t(locale, "vdocRegistration")}</option>
                <option value="accounting_control">{t(locale, "vdocAccounting")}</option>
                <option value="insurance">{t(locale, "vdocInsurance")}</option>
                <option value="tuv_hu">{t(locale, "vdocTuvHu")}</option>
                <option value="leasing">{t(locale, "vdocLeasing")}</option>
                <option value="other">{t(locale, "otherDoc")}</option>
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Input name="provider" defaultValue={doc.provider ?? ""} placeholder={t(locale, "provider")} />
                <Input name="number" defaultValue={doc.number ?? ""} placeholder={t(locale, "docNumber")} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input name="issued_on" type="date" defaultValue={doc.issued_on ?? ""} />
                <Input name="expires_on" type="date" defaultValue={doc.expires_on ?? ""} />
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" name="no_expiry" defaultChecked={!doc.expires_on} className="size-4" />
                {t(locale, "docIndefinite")}
              </label>
              <Button type="submit" variant="secondary" className="w-full">{t(locale, "save")}</Button>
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

      {showAdd && (
        <form action={addDoc} className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}>
          <p className="text-xs font-semibold text-muted-foreground">{t(locale, "addDocument")}</p>
          <div>
            <Label htmlFor="doc_type">{t(locale, "documentType")}</Label>
            <Select id="doc_type" name="doc_type" defaultValue="registration">
              <option value="registration">{t(locale, "vdocRegistration")}</option>
              <option value="accounting_control">{t(locale, "vdocAccounting")}</option>
              <option value="insurance">{t(locale, "vdocInsurance")}</option>
              <option value="tuv_hu">{t(locale, "vdocTuvHu")}</option>
              <option value="leasing">{t(locale, "vdocLeasing")}</option>
              <option value="other">{t(locale, "otherDoc")}</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="provider">{t(locale, "provider")}</Label>
              <Input id="provider" name="provider" />
            </div>
            <div>
              <Label htmlFor="number">{t(locale, "docNumber")}</Label>
              <Input id="number" name="number" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="issued_on">{t(locale, "issuedOn")}</Label>
              <Input id="issued_on" name="issued_on" type="date" />
            </div>
            <div>
              <Label htmlFor="expires_on">{t(locale, "expiresOn")}</Label>
              <Input id="expires_on" name="expires_on" type="date" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" name="no_expiry" className="size-4" />
            {t(locale, "docIndefinite")}
          </label>
          <Button type="submit" className="w-full">
            {t(locale, "save")}
          </Button>
        </form>
      )}
    </section>
  );
}
