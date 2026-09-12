"use client";

// Тип документа авто одним блоком. Клиентский он ради подписи двух колонок:
// у разных типов документов «выдал» и «номер» называются по-разному, и подпись
// должна следовать за выбором в списке.
//
// Страховки в списке нет намеренно: полисы живут в разделе «Страховки», где у
// них своя история взносов и сканы. Держать их ещё и здесь значило бы иметь два
// ответа на вопрос «чем застрахована машина».
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Input, Label, Select } from "@/components/ui/input";
import type { VehicleDocumentType } from "@/types/database";

// Для новых документов (12.09): Zulassung, HU/TÜV, гарантия дилера, пакет
// обслуживания, другие. Лизинг, «контроль бухгалтерии» и страховка — только
// у заведённых раньше: правка не должна молча переписывать их тип.
const DOC_TYPES: VehicleDocumentType[] = [
  "registration",
  "tuv_hu",
  "warranty",
  "maintenance_package",
  "other",
];

const DOC_TYPE_KEY: Record<string, string> = {
  registration: "vdocRegistration",
  accounting_control: "vdocAccounting",
  insurance: "vdocInsurance",
  tuv_hu: "vdocTuvHu",
  leasing: "vdocLeasing",
  warranty: "vdocWarranty",
  maintenance_package: "vdocMaintenancePackage",
  other: "otherDoc",
};

/** Подпись первого поля по типу: у гарантии это дилер, у пакета — какой. */
const PROVIDER_KEY: Partial<Record<VehicleDocumentType, string>> = {
  warranty: "warrantyDealer",
  maintenance_package: "vdocPackageName",
};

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
  };
}) {
  const { t } = useI18n();
  const [type, setType] = useState<VehicleDocumentType>(defaultType);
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
          {(DOC_TYPES.includes(defaultType) ? DOC_TYPES : [defaultType, ...DOC_TYPES]).map((dt) => (
            <option key={dt} value={dt}>
              {t(DOC_TYPE_KEY[dt] ?? "otherDoc")}
            </option>
          ))}
        </Select>
      </div>

      {/* Суть типа простыми словами, с немецким термином впереди: пользователь
          спрашивал, что такое «пакет обслуживания». */}
      {type === "maintenance_package" && (
        <p className="text-[11px] text-muted-foreground">{t("vdocMaintenancePackageHint")}</p>
      )}
      {type === "warranty" && (
        <p className="text-[11px] text-muted-foreground">{t("vdocWarrantyHint")}</p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor={id("provider")}>{t(PROVIDER_KEY[type] ?? "provider")}</Label>
          <Input id={id("provider")} name="provider" defaultValue={defaults?.provider ?? ""} />
        </div>
        <div>
          <Label htmlFor={id("number")}>{t("docNumber")}</Label>
          <Input id={id("number")} name="number" defaultValue={defaults?.number ?? ""} />
        </div>
      </div>
    </>
  );
}
