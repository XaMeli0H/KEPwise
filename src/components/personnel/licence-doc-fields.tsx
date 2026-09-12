"use client";

// src/components/personnel/licence-doc-fields.tsx — тип документа и, если это
// водительское удостоверение, его категории со страной выдачи.
//
// Раньше категории стояли отдельным блоком в «Редактировать сотрудника», рядом
// с телефоном и адресом. Кадровик заводил права как документ, а категории
// указывал совсем в другом месте — и половину раз не указывал вовсе. Теперь
// вопрос задаётся там, где человек и так держит удостоверение в руках.
//
// Клиентский компонент нужен ровно ради одного: показать категории только при
// выбранном типе «Права». Всё остальное — обычные поля формы, и уходят они той
// же серверной формой, в которую компонент вложен.
//
// Значения — данные ЧЕЛОВЕКА (employees.licence_*), а не строки документа: по
// категориям решают, кого можно посадить за фургон, и ответ не должен зависеть
// от того, какую из двух копий удостоверения открыли.

import { useState } from "react";
import { Input, Label, Select } from "@/components/ui/input";
import { LICENCE_CATEGORIES } from "@/lib/personnel/licence";
import { t, type Locale } from "@/lib/i18n/messages";
import type { DocumentType } from "@/types/database";

export function LicenceDocFields({
  locale,
  defaultType,
  categories,
  country,
  id,
}: {
  locale: Locale;
  defaultType: DocumentType;
  categories: string[];
  country: string | null;
  /** Нужен только там, где у поля есть подпись через htmlFor. */
  id?: string;
}) {
  const [type, setType] = useState<DocumentType>(defaultType);

  return (
    <>
      <div>
        {id && <Label htmlFor={id}>{t(locale, "documentType")}</Label>}
        <Select
          id={id}
          name="doc_type"
          defaultValue={defaultType}
          onChange={(event) => setType(event.target.value as DocumentType)}
        >
          <option value="contract">{t(locale, "contractDoc")}</option>
          <option value="insurance">{t(locale, "insuranceDoc")}</option>
          <option value="drivers_license">{t(locale, "licenseDoc")}</option>
          <option value="other">{t(locale, "otherDoc")}</option>
          {/* KEP-Ausweis не в общем списке (12.09), но: правка существующего
              Ausweis не должна молча превращать его в договор, а ссылка из
              Marktzugang (?type=ausweis) должна его предлагать. */}
          {defaultType === "ausweis" && <option value="ausweis">{t(locale, "ausweisDoc")}</option>}
        </Select>
      </div>

      {type === "drivers_license" && (
        // Галочки, а не поле ввода: набранное руками «B1» или кириллическую «Х»
        // пришлось бы молча отбрасывать, а тихо терять категорию нельзя.
        <fieldset className="space-y-2 rounded-xl border border-border p-3">
          <legend className="px-1 text-xs font-semibold text-muted-foreground">
            {t(locale, "licenceCategories")}
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {LICENCE_CATEGORIES.map((c) => (
              <label key={c} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="licence_categories"
                  value={c}
                  defaultChecked={categories.includes(c)}
                  className="size-5 rounded"
                />
                {c}
              </label>
            ))}
          </div>
          <div className="max-w-40">
            <Label>{t(locale, "licenceCountry")}</Label>
            <Input
              name="licence_country"
              maxLength={2}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              pattern="[A-Za-z]{2}"
              placeholder="DE"
              defaultValue={country ?? ""}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">{t(locale, "licenceDocHint")}</p>
        </fieldset>
      )}
    </>
  );
}
