// src/components/fleet/vehicle-documents-section.tsx
import { addVehicleDocument, deleteVehicleDocument } from "@/lib/actions/vehicle-documents";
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
}: {
  vehicleId: string;
  documents: VehicleDocument[];
  today: string;
  locale: Locale;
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
      expires_on: field("expires_on"),
    });
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "documents")}</p>

      <ul className="mb-4 space-y-2">
        {documents.length === 0 && <li className="text-sm text-muted-foreground">—</li>}
        {documents.map((doc) => {
          const status = documentStatus(doc.expires_on, today);
          return (
            <li
              key={doc.id}
              className="flex items-center justify-between rounded-xl border border-border p-3 text-sm"
            >
              <div>
                <p className="font-medium">
                  {t(locale, DOC_TYPE_KEY[doc.doc_type] ?? "otherDoc")}
                  {doc.number ? ` · ${doc.number}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {doc.expires_on ?? t(locale, "noExpiry")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}>
                  {t(locale, STATUS_KEY[status])}
                </span>
                <form
                  action={async () => {
                    "use server";
                    await deleteVehicleDocument({ id: doc.id, vehicle_id: vehicleId });
                  }}
                >
                  <button
                    type="submit"
                    className="text-xs text-muted-foreground hover:text-red-600"
                    aria-label={t(locale, "delete")}
                  >
                    ✕
                  </button>
                </form>
              </div>
            </li>
          );
        })}
      </ul>

      <form action={addDoc} className="space-y-3 border-t border-border pt-3">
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
        <Button type="submit" className="w-full">
          {t(locale, "save")}
        </Button>
      </form>
    </section>
  );
}
