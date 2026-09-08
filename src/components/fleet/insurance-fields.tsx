"use client";

// Тип документа + страховые поля одним блоком. Клиентский он ровно ради одного:
// поля полиса нужны только у страховки, и показывать их у свидетельства о
// регистрации — засорять форму. Список типов живёт здесь же, чтобы select и
// зависящий от него блок не разъезжались.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Input, Label, Select } from "@/components/ui/input";
import { INSURANCE_KINDS, type VehicleDocumentType } from "@/types/database";

const DOC_TYPES: VehicleDocumentType[] = [
  "registration",
  "accounting_control",
  "insurance",
  "tuv_hu",
  "leasing",
  "other",
];

const DOC_TYPE_KEY: Record<VehicleDocumentType, string> = {
  registration: "vdocRegistration",
  accounting_control: "vdocAccounting",
  insurance: "vdocInsurance",
  tuv_hu: "vdocTuvHu",
  leasing: "vdocLeasing",
  other: "otherDoc",
};

const KIND_KEY = {
  haftpflicht: "insHaftpflicht",
  teilkasko: "insTeilkasko",
  vollkasko: "insVollkasko",
} as const;

export function VehicleDocTypeFields({
  idPrefix,
  defaultType = "registration",
  defaults,
}: {
  /** Уникальная приставка к id — на странице форм несколько. */
  idPrefix: string;
  defaultType?: VehicleDocumentType;
  defaults?: {
    provider?: string | null;
    number?: string | null;
    insurance_kind?: string | null;
    deductible?: number | null;
    premium?: number | null;
    premium_period?: string | null;
  };
}) {
  const { t } = useI18n();
  const [type, setType] = useState<VehicleDocumentType>(defaultType);
  const insurance = type === "insurance";
  const id = (name: string) => `${idPrefix}-${name}`;

  return (
    <>
      <div>
        <Label htmlFor={id("doc_type")}>{t("documentType")}</Label>
        <Select
          id={id("doc_type")}
          name="doc_type"
          value={type}
          onChange={(ev) => setType(ev.target.value as VehicleDocumentType)}
        >
          {DOC_TYPES.map((dt) => (
            <option key={dt} value={dt}>
              {t(DOC_TYPE_KEY[dt])}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          {/* У страховки те же две колонки называются иначе: страховщик и номер
              полиса. Подписи живут здесь, чтобы следовать за выбором типа. */}
          <Label htmlFor={id("provider")}>{t(insurance ? "insurer" : "provider")}</Label>
          <Input id={id("provider")} name="provider" defaultValue={defaults?.provider ?? ""} />
        </div>
        <div>
          <Label htmlFor={id("number")}>{t(insurance ? "policyNumber" : "docNumber")}</Label>
          <Input id={id("number")} name="number" defaultValue={defaults?.number ?? ""} />
        </div>
      </div>

      {insurance && (
        <div className="space-y-2 rounded-xl border border-border p-3">
          <div>
            <Label htmlFor={id("insurance_kind")}>{t("insuranceKind")}</Label>
            <Select
              id={id("insurance_kind")}
              name="insurance_kind"
              defaultValue={defaults?.insurance_kind ?? "haftpflicht"}
            >
              {INSURANCE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(KIND_KEY[k])}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor={id("deductible")}>{t("deductible")}</Label>
              <Input
                id={id("deductible")}
                name="deductible"
                inputMode="decimal"
                defaultValue={defaults?.deductible ?? ""}
              />
            </div>
            <div>
              <Label htmlFor={id("premium")}>{t("insurancePremium")}</Label>
              <Input
                id={id("premium")}
                name="premium"
                inputMode="decimal"
                defaultValue={defaults?.premium ?? ""}
              />
              <Select
                aria-label={t("insurancePremium")}
                name="premium_period"
                defaultValue={defaults?.premium_period ?? "year"}
                className="mt-1"
              >
                <option value="year">{t("perYear")}</option>
                <option value="month">{t("perMonth")}</option>
              </Select>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
