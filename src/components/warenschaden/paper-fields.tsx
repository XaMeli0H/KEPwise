"use client";

// Блок «Бумага Auftraggeber (UHB)» формы требования (по образцу client-document-fields жалоб): поля
// письма — Schaden-Nr., даты, крестик «Verlust / beschädigt», Forderung, вес, адреса,
// Kreditorennummer, депо, Rechnungs-Nr. Сумма у закрытого «Потеряно» под замком.
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import { DateField } from "@/components/ui/date-field";
import { WARENSCHADEN_KINDS } from "@/lib/warenschaden/status";
import type { ClaimFormState } from "@/lib/warenschaden/form";

export function PaperFields({
  values,
  onChange,
  field,
  label,
  open,
  onToggle,
  amountLocked,
  invalid,
  amountBad,
  weightBad,
  lockedHint,
}: {
  values: ClaimFormState;
  onChange: (p: Partial<ClaimFormState>) => void;
  field: string;
  label: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  amountLocked: boolean;
  /** Сумма или вес не читаются как число (после попытки сохранить). */
  invalid: boolean;
  amountBad: boolean;
  weightBad: boolean;
  lockedHint: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <details
      open={open}
      onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}
      className="group rounded-xl border border-border p-3"
    >
      <summary className="cursor-pointer list-none text-sm font-medium">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span> {t("uhbFormPaper")}
      </summary>
      <div className="mt-3 space-y-3">
        <label className={label}>
          {t("uhbClaimNo")}
          <input type="text" value={values.clientClaimNo} onChange={(e) => onChange({ clientClaimNo: e.target.value })} className={field} />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={label}>
            {t("uhbLetterDate")}
            <DateField value={values.letterDate} onChange={(e) => onChange({ letterDate: e.target.value })} className={field} />
          </label>
          <label className={label}>
            {t("uhbAplDate")}
            <DateField value={values.aplDate} onChange={(e) => onChange({ aplDate: e.target.value })} className={field} />
          </label>
        </div>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs text-muted-foreground">{t("uhbKindOnPaper")}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {WARENSCHADEN_KINDS.map((k) => (
              <label key={k} className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm">
                <input type="radio" name="uhb-kind" checked={values.kind === k} onChange={() => onChange({ kind: k })} />
                {t(`uhbKind_${k}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            {t("uhbAmount")}, €
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={values.amount}
              onChange={(e) => onChange({ amount: e.target.value })}
              disabled={amountLocked}
              aria-invalid={amountBad}
              className={`${field} disabled:opacity-60`}
            />
          </label>
          <label className={label}>
            {t("uhbWeight")}
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={values.weight}
              onChange={(e) => onChange({ weight: e.target.value })}
              aria-invalid={weightBad}
              className={field}
            />
          </label>
        </div>
        {lockedHint}
        {invalid && <p className="text-xs text-danger">{t("errAmountInvalid")}</p>}
        <label className={label}>
          {t("uhbDeliveryAddress")}
          <textarea
            value={values.deliveryAddress}
            onChange={(e) => onChange({ deliveryAddress: e.target.value })}
            rows={2}
            className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
          />
        </label>
        <label className={label}>
          {t("uhbAddressee")}
          <textarea
            value={values.addressee}
            onChange={(e) => onChange({ addressee: e.target.value })}
            rows={2}
            className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
          />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className={label}>
            {t("uhbCreditorNo")}
            <input type="text" value={values.creditorNo} onChange={(e) => onChange({ creditorNo: e.target.value })} className={field} />
          </label>
          <label className={label}>
            {t("uhbDepot")}
            <input type="text" value={values.depotCode} onChange={(e) => onChange({ depotCode: e.target.value })} className={field} />
          </label>
          <label className={label}>
            {t("uhbInvoiceNote")}
            <input type="text" value={values.invoiceNote} onChange={(e) => onChange({ invoiceNote: e.target.value })} className={field} />
          </label>
        </div>
      </div>
    </details>
  );
}
