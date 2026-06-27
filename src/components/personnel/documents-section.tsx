// src/components/personnel/documents-section.tsx
import { addEmployeeDocument, updateEmployeeDocument, deleteEmployeeDocument } from "@/lib/actions/personnel";
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { DocumentType, EmployeeDocument } from "@/types/database";

const STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

const DOC_TYPE_KEY: Record<DocumentType, string> = {
  contract: "contractDoc",
  ausweis: "ausweisDoc",
  drivers_license: "licenseDoc",
  other: "otherDoc",
};

const STATUS_BADGE: Record<DocumentStatus, string> = {
  ok: "bg-emerald-100 text-emerald-700",
  expiring: "bg-amber-100 text-amber-700",
  expired: "bg-red-100 text-red-700",
  no_expiry: "bg-muted text-muted-foreground",
};

export function DocumentsSection({
  employeeId,
  documents,
  today,
  locale,
  showList = true,
  showAdd = true,
}: {
  employeeId: string;
  documents: EmployeeDocument[];
  today: string;
  locale: Locale;
  showList?: boolean;
  showAdd?: boolean;
}) {
  async function addDoc(formData: FormData) {
    "use server";
    // Trimmed-or-null: blank/whitespace optional fields become null.
    const field = (key: string) => String(formData.get(key) ?? "").trim() || null;
    await addEmployeeDocument({
      employee_id: employeeId,
      doc_type: String(formData.get("doc_type")) as DocumentType,
      provider: field("provider"),
      number: field("number"),
      issued_on: field("issued_on"),
      expires_on: formData.get("no_expiry") === "on" ? null : field("expires_on"),
    });
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <p className="mb-3 text-sm font-semibold">{t(locale, "documents")}</p>

      <ul className="space-y-2">
        {documents.length === 0 && (
          <li className="text-sm text-muted-foreground">—</li>
        )}
        {documents.map((doc) => {
          const status = documentStatus(doc.expires_on, today);
          return (
            <li key={doc.id} className="rounded-xl border border-border text-sm">
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {t(locale, DOC_TYPE_KEY[doc.doc_type] ?? "otherDoc")}
                      {doc.provider ? ` · ${doc.provider}` : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {doc.expires_on ?? t(locale, "noExpiry")}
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
                      await updateEmployeeDocument({
                        id: doc.id,
                        employee_id: employeeId,
                        doc_type: String(formData.get("doc_type")) as DocumentType,
                        provider: field("provider"),
                        number: field("number"),
                        issued_on: field("issued_on"),
                        expires_on: formData.get("no_expiry") === "on" ? null : field("expires_on"),
                      });
                    }}
                    className="space-y-2"
                  >
                    <Select name="doc_type" defaultValue={doc.doc_type}>
                      <option value="contract">{t(locale, "contractDoc")}</option>
                      <option value="ausweis">{t(locale, "ausweisDoc")}</option>
                      <option value="drivers_license">{t(locale, "licenseDoc")}</option>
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
                      await deleteEmployeeDocument({ id: doc.id, employee_id: employeeId });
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
        })}
      </ul>
        </>
      )}

      {showAdd && (
      <form action={addDoc} className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}>
        <p className="text-xs font-semibold text-muted-foreground">
          {t(locale, "addDocument")}
        </p>
        <div>
          <Label htmlFor="doc_type">{t(locale, "documentType")}</Label>
          <Select id="doc_type" name="doc_type" defaultValue="ausweis">
            <option value="contract">{t(locale, "contractDoc")}</option>
            <option value="ausweis">{t(locale, "ausweisDoc")}</option>
            <option value="drivers_license">{t(locale, "licenseDoc")}</option>
            <option value="other">{t(locale, "otherDoc")}</option>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="provider">{t(locale, "provider")}</Label>
            <Input id="provider" name="provider" placeholder="GLS / DPD" />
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
