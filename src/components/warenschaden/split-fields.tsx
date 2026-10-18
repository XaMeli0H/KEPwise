"use client";

// Блок «Кто погасил» (спек «Закрытие и «кто погасил»»): пресеты «Фирма» / «50 / 50» /
// «Водитель» и «Другая сумма» (доля фирмы, остаток — водителю). Итог водителя считается на
// лету тем же `splitAmounts`, что и на сервере. Степень вины — при доле водителя > 0
// (обязательна по правилу фирмы). Без водителя — только «Фирма». Сумма пуста на бумаге —
// поле суммы здесь же, обязательное (п. 10).
import { useId } from "react";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import { FileField } from "@/components/ui/file-field";
import { WARENSCHADEN_FAULTS } from "@/lib/warenschaden/status";
import { parseDecimal, splitPreview, type SplitDraft } from "@/lib/warenschaden/form";
import type { SplitPreset } from "@/lib/warenschaden/split";
import type { WarenschadenFault } from "@/types/database";

const PRESETS: { preset: SplitPreset; key: string }[] = [
  { preset: "company", key: "uhbSplitCompany" },
  { preset: "half", key: "uhbSplitHalf" },
  { preset: "driver", key: "uhbSplitDriver" },
  { preset: "custom", key: "uhbSplitCustom" },
];

export function SplitFields({
  amount,
  amountInput,
  hasDriver,
  faultRequired,
  draft,
  onDraft,
  onFiles,
  fileKey,
  touched,
}: {
  /** Сумма требования; null — поле суммы ниже (`amountInput`). */
  amount: number | null;
  amountInput?: { value: string; onChange: (v: string) => void };
  hasDriver: boolean;
  faultRequired: boolean;
  draft: SplitDraft;
  onDraft: (d: SplitDraft) => void;
  onFiles: (files: File[]) => void;
  fileKey: number;
  /** Нажали «сохранить» — показать, чего не хватает. */
  touched: boolean;
}) {
  const { t, locale } = useI18n();
  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "block space-y-1 text-xs text-muted-foreground";
  const set = (p: Partial<SplitDraft>) => onDraft({ ...draft, ...p });
  const eur = (n: number) => `${formatNumber(n, locale, 2)} €`;

  const typed = amount ?? (amountInput ? parseDecimal(amountInput.value) : null);
  const effective = typed !== null && Number.isFinite(typed) && typed > 0 ? typed : null;
  const fileId = useId();
  const preview = splitPreview(effective, draft);
  const driverShare = (preview?.driverEur ?? 0) > 0;

  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">{t("uhbWhoPaid")}</legend>

      {amount === null && amountInput && (
        <label className={label}>
          {t("uhbAmount")}, € *
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={amountInput.value}
            onChange={(e) => amountInput.onChange(e.target.value)}
            aria-invalid={touched && effective === null}
            className={field}
          />
          {touched && effective === null && (
            <span className="block text-danger">{t("errWarenschadenAmountRequired")}</span>
          )}
        </label>
      )}
      {amount !== null && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("uhbAmount")}:</span> {eur(amount)}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        {PRESETS.map(({ preset, key }) => {
          const active = draft.preset === preset;
          const blocked = !hasDriver && preset !== "company";
          return (
            <button
              key={preset}
              type="button"
              // «Фирма» — доли водителя нет, степень вины от прежнего выбора не должна уйти в итог.
              onClick={() => set(preset === "company" ? { preset, faultLevel: "" } : { preset })}
              disabled={blocked}
              aria-pressed={active}
              className={`min-h-11 rounded-full px-3 text-sm font-medium disabled:opacity-40 ${
                active ? "bg-accent text-accent-foreground" : "border border-border bg-card"
              }`}
            >
              {t(key)}
            </button>
          );
        })}
      </div>
      {!hasDriver && <p className="text-xs text-muted-foreground">{t("errWarenschadenNoDriverShare")}</p>}

      {draft.preset === "custom" && (
        <label className={label}>
          {t("uhbSplitCompanyEur")}
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={draft.companyEur}
            onChange={(e) => set({ companyEur: e.target.value })}
            aria-invalid={touched && !preview}
            className={field}
          />
          {touched && effective !== null && !preview && (
            <span className="block text-danger">{t("errWarenschadenSplitMismatch")}</span>
          )}
        </label>
      )}

      {preview && (
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm tabular-nums">
          <p>
            <span className="block text-xs text-muted-foreground">{t("uhbSplitCompanyEur")}</span>
            {eur(preview.companyEur)}
          </p>
          <p>
            <span className="block text-xs text-muted-foreground">{t("uhbSplitDriverEur")}</span>
            {eur(preview.driverEur)}
          </p>
        </div>
      )}

      {driverShare && (
        <label className={label}>
          {t("uhbFaultLevel")}
          {faultRequired ? " *" : ""}
          <select
            value={draft.faultLevel}
            onChange={(e) => set({ faultLevel: e.target.value as WarenschadenFault | "" })}
            aria-invalid={touched && faultRequired && !draft.faultLevel}
            className={field}
          >
            <option value="">—</option>
            {WARENSCHADEN_FAULTS.map((f) => (
              <option key={f} value={f}>
                {t(`uhbFault_${f}`)}
              </option>
            ))}
          </select>
          {touched && faultRequired && !draft.faultLevel && (
            <span className="block text-danger">{t("errWarenschadenFaultRequired")}</span>
          )}
        </label>
      )}

      <label className={label}>
        {t("uhbSplitComment")}
        <textarea
          value={draft.comment}
          onChange={(e) => set({ comment: e.target.value })}
          rows={2}
          maxLength={4000}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
        />
      </label>
      <div className={label}>
        <label htmlFor={fileId} className="block">
          {t("uhbSplitFile")}
        </label>
        <FileField
          key={fileKey}
          id={fileId}
          multiple
          accept="image/*,application/pdf"
          onChange={(e) => onFiles(Array.from(e.target.files ?? []))}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("uhbSplitNote")}</p>
    </fieldset>
  );
}
