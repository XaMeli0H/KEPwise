// src/components/personnel/documents-section.tsx
import { addEmployeeDocument, updateEmployeeDocument, deleteEmployeeDocument } from "@/lib/actions/personnel";
import { redirect } from "next/navigation";
import { setEmployeeDetails } from "@/lib/actions/employees";
import { LicenceDocFields } from "@/components/personnel/licence-doc-fields";
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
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

export function DocumentsSection({
  employeeId,
  documents,
  today,
  locale,
  licenceCategories = [],
  licenceCountry = null,
  carrier = null,
  returnTo,
  showList = true,
  showAdd = true,
  canEdit = true,
}: {
  employeeId: string;
  documents: EmployeeDocument[];
  today: string;
  locale: Locale;
  /** Категории и страна — данные человека, форма документа их только спрашивает. */
  licenceCategories?: string[];
  licenceCountry?: string | null;
  /**
   * Перевозчик компании (`organizations.carrier`) — почти всегда тот же, что
   * стоит на KEP-Ausweis: спрашивать его заново на каждый документ было
   * лишним полем ради значения, которое и так известно. Подставляем как
   * значение по умолчанию, а не убираем совсем: субподрядчик под двумя сетями
   * иногда встречается, и поле остаётся редактируемым.
   */
  carrier?: string | null;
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
    // Trimmed-or-null: blank/whitespace optional fields become null.
    const field = (key: string) => String(formData.get(key) ?? "").trim() || null;
    const docType = String(formData.get("doc_type")) as DocumentType;
    await addEmployeeDocument({
      employee_id: employeeId,
      doc_type: docType,
      provider: field("provider"),
      number: field("number"),
      issued_on: field("issued_on"),
      expires_on: field("expires_on"),
    });
    await saveLicence(employeeId, formData, docType);
    if (returnTo) redirect(returnTo);
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <p className="mb-3 text-sm font-semibold">{t(locale, "documents")}</p>

      <ul className="space-y-2">
        {/* Как у машины: чего нет — так и сказано, с названием документа.
            Прочерк не отличал «не заведено» от «не показываем». */}
        {(["contract", "ausweis", "drivers_license"] as DocumentType[])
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
                      const docType = String(formData.get("doc_type")) as DocumentType;
                      await updateEmployeeDocument({
                        id: doc.id,
                        employee_id: employeeId,
                        doc_type: docType,
                        provider: field("provider"),
                        number: field("number"),
                        issued_on: field("issued_on"),
                        expires_on: field("expires_on"),
                      });
                      await saveLicence(employeeId, formData, docType);
                    }}
                    className="space-y-2"
                  >
                    <LicenceDocFields
                      locale={locale}
                      defaultType={doc.doc_type}
                      categories={licenceCategories}
                      country={licenceCountry}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <Input name="provider" defaultValue={doc.provider ?? ""} placeholder={t(locale, "provider")} />
                      <Input name="number" defaultValue={doc.number ?? ""} placeholder={t(locale, "docNumber")} />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Input name="issued_on" type="date" defaultValue={doc.issued_on ?? ""} />
                      </div>
                      <div>
                        <Input name="expires_on" type="date" defaultValue={doc.expires_on ?? ""} />
                        <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "docExpiryHint")}</p>
                      </div>
                    </div>
                    <SubmitButton variant="secondary" className="w-full">{t(locale, "save")}</SubmitButton>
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
                )}
              </details>
            </li>
          );
        })}
      </ul>
        </>
      )}

      {showAdd && canEdit && (
      <form action={addDoc} className={`space-y-3 ${showList ? "mt-4 border-t border-border pt-4" : ""}`}>
        {/* Подпись — только под списком: на отдельном экране заголовок в шапке. */}
        {showList && (
          <p className="text-xs font-semibold text-muted-foreground">
            {t(locale, "addDocument")}
          </p>
        )}
        <LicenceDocFields
          locale={locale}
          defaultType="ausweis"
          categories={licenceCategories}
          country={licenceCountry}
          id="doc_type"
        />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="provider">{t(locale, "provider")}</Label>
            <Input id="provider" name="provider" defaultValue={carrier ?? ""} placeholder="GLS / DPD / Hermes" />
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
            <p className="mt-1 text-[11px] text-muted-foreground">{t(locale, "docExpiryHint")}</p>
          </div>
        </div>
        <SubmitButton className="w-full">
          {t(locale, "save")}
        </SubmitButton>
      </form>
      )}
    </section>
  );
}
