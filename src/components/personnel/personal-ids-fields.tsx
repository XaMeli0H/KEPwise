// src/components/personnel/personal-ids-fields.tsx
"use client";

import { useEffect, useState, type FocusEvent, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { useI18n } from "@/lib/i18n/context";
import { Input, Label } from "@/components/ui/input";
import {
  formatIban,
  formatSvNumber,
  formatTaxId,
  isValidIban,
  isValidSvNumber,
  isValidTaxId,
  normalizeIban,
  normalizeSvNumber,
  normalizeTaxId,
} from "@/lib/personnel/ids";

export type PersonalIdsValues = {
  tax_id?: string;
  social_security_number?: string;
  health_insurance?: string;
  iban?: string;
  children_count?: number | null;
};

type Check = {
  normalize: (raw: string) => string;
  isValid: (value: string) => boolean;
  format?: (value: string) => string;
  message: string;
};

/**
 * Кадровые номера сотрудника — один блок для формы создания и для формы карточки.
 *
 * Проверка живёт в самом поле: на уходе фокуса значение нормализуется, и ошибка
 * отдаётся браузеру через setCustomValidity — он сам не пустит форму дальше.
 * Это единственный способ, одинаково работающий в обеих формах: у серверной формы
 * карточки канала для возврата ошибки нет. Сервер всё равно проверяет повторно.
 */
export function PersonalIdsFields({ values = {} }: { values?: PersonalIdsValues }) {
  const { t } = useI18n();
  // Кассы — подсказкой из общего справочника (208): название как в справочнике
  // база сама переводит в код кассы (210), и Marktzugang знает, от какой кассы
  // нужна справка. Свободный текст по-прежнему разрешён.
  const [insurers, setInsurers] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void createClient()
      .from("health_insurers")
      .select("name")
      .is("active_to", null)
      .order("name")
      .then(({ data }) => {
        if (alive) setInsurers(((data ?? []) as { name: string }[]).map((h) => h.name));
      });
    return () => {
      alive = false;
    };
  }, []);

  const guard = (check: Check) => ({
    onInput: (event: FormEvent<HTMLInputElement>) => {
      event.currentTarget.setCustomValidity("");
    },
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      const el = event.currentTarget;
      const value = check.normalize(el.value);
      if (!check.isValid(value)) {
        el.setCustomValidity(check.message);
        return;
      }
      el.setCustomValidity("");
      el.value = value && check.format ? check.format(value) : value;
    },
  });

  return (
    <>
      <fieldset className="space-y-3 rounded-xl border border-border p-3">
        <legend className="px-1 text-xs font-semibold text-muted-foreground">
          {t("personalDataSection")}
        </legend>
        {/* justify-end: подписи номеров разной длины и переносятся на вторую
            строку — без этого поля в колонках встают на разной высоте. */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex flex-col justify-end">
            <Label htmlFor="tax_id">{t("taxId")}</Label>
            <Input
              id="tax_id"
              name="tax_id"
              inputMode="numeric"
              autoComplete="off"
              placeholder="12 345 678 901"
              defaultValue={formatTaxId(values.tax_id ?? "")}
              {...guard({
                normalize: normalizeTaxId,
                isValid: isValidTaxId,
                format: formatTaxId,
                message: t("invalidTaxId"),
              })}
            />
          </div>
          <div className="flex flex-col justify-end">
            <Label htmlFor="social_security_number">{t("socialSecurityNumber")}</Label>
            <Input
              id="social_security_number"
              name="social_security_number"
              autoComplete="off"
              placeholder="12 190555 M 123"
              defaultValue={formatSvNumber(values.social_security_number ?? "")}
              {...guard({
                normalize: normalizeSvNumber,
                isValid: isValidSvNumber,
                format: formatSvNumber,
                message: t("invalidSocialSecurityNumber"),
              })}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <Label htmlFor="health_insurance">{t("healthInsurance")}</Label>
            <Input
              id="health_insurance"
              name="health_insurance"
              autoComplete="off"
              list="health-insurers"
              defaultValue={values.health_insurance ?? ""}
            />
            <datalist id="health-insurers">
              {insurers.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{t("healthInsuranceHint")}</p>
          </div>
          <div>
            {/* Число детей — кадровые данные (Kinderfreibeträge, надбавка к
                Pflegeversicherung у бездетных), поэтому в защищённом блоке,
                а не среди общих полей карточки. */}
            <Label htmlFor="children_count">{t("childrenCount")}</Label>
            <Input
              id="children_count"
              name="children_count"
              type="number"
              inputMode="numeric"
              min={0}
              max={20}
              step={1}
              defaultValue={values.children_count ?? ""}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3 rounded-xl border border-border p-3">
        <legend className="px-1 text-xs font-semibold text-muted-foreground">
          {t("bankAccountSection")}
        </legend>
        <div>
          <Label htmlFor="iban">{t("ibanLabel")}</Label>
          <Input
            id="iban"
            name="iban"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="DE89 3704 0044 0532 0130 00"
            defaultValue={formatIban(values.iban ?? "")}
            {...guard({
              normalize: normalizeIban,
              isValid: isValidIban,
              format: formatIban,
              message: t("invalidIban"),
            })}
          />
        </div>
      </fieldset>
    </>
  );
}
