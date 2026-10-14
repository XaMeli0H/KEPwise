"use client";

// Секция «Документ GLS» (раскрывается): поля Task Report и Paketdaten. Термины GLS
// не переводятся (docs/i18n-glossary.md). Рукописная пометка — с напоминанием проверить.
import { useI18n } from "@/lib/i18n/context";
import { DateTimeField } from "@/components/ui/date-time-field";
import { GLS_CATEGORY_SUGGESTIONS, GLS_REASON_SUGGESTIONS } from "@/lib/complaints/reason-map";
import type { GlsFlags } from "@/types/database";
import { SuggestInput } from "./suggest-input";

export type GlsDocValues = {
  glsTaskNo: string;
  /** Fälligkeit — местная минута `YYYY-MM-DDTHH:mm` или пусто. */
  documentDue: string;
  glsTaskStatus: string;
  carrierCategory: string;
  carrierReason: string;
  glsFlags: GlsFlags;
  infoRaw: string;
  handwrittenNote: string;
  deliveredInfo: string;
  deliveryAddress: string;
  glsDriverName: string;
};

export function hasGlsDocData(v: GlsDocValues): boolean {
  return Boolean(
    v.glsTaskNo || v.documentDue || v.glsTaskStatus || v.carrierCategory || v.carrierReason || v.infoRaw ||
      v.handwrittenNote || v.deliveredInfo || v.deliveryAddress || v.glsDriverName ||
      Object.values(v.glsFlags).some(Boolean),
  );
}

export function GlsDocumentFields({
  values,
  onChange,
  field,
  label,
  defaultOpen,
  taskNotice,
}: {
  values: GlsDocValues;
  onChange: (patch: Partial<GlsDocValues>) => void;
  field: string;
  label: string;
  defaultOpen: boolean;
  /** Блок «Эта задача уже есть» — сразу под номером Task, где его ввели. */
  taskNotice?: React.ReactNode;
}) {
  const { t } = useI18n();
  // Без w-full: поле времени внутри держит свою ширину (w-28), иначе дата сжимается.
  const dateTimeField = field.replace("w-full ", "");
  const area = "w-full rounded-xl border border-border bg-card p-3 text-sm";
  const flag = (key: keyof GlsFlags, text: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={Boolean(values.glsFlags[key])}
        onChange={(e) => onChange({ glsFlags: { ...values.glsFlags, [key]: e.target.checked } })}
        className="size-5"
      />
      {text}
    </label>
  );
  return (
    <details open={defaultOpen} className="group rounded-xl border border-border p-3">
      <summary className="cursor-pointer list-none text-sm font-medium">
        <span className="inline-block transition-transform group-open:rotate-90">›</span> {t("cformGlsDoc")}
      </summary>
      <div className="mt-3 space-y-3">
        <label className={label}>
          {t("cformTaskNo")}
          <input
            type="text"
            value={values.glsTaskNo}
            onChange={(e) => onChange({ glsTaskNo: e.target.value })}
            placeholder="TSK DE2000 0204344"
            className={field}
          />
        </label>
        {taskNotice}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={label}>
            {t("cformDueDoc")}
            <DateTimeField
              value={values.documentDue}
              onChange={(e) => onChange({ documentDue: e.target.value })}
              className={dateTimeField}
              aria-label={t("cformDueDoc")}
            />
          </label>
          <label className={label}>
            {t("cformGlsStatus")}
            <input
              type="text"
              value={values.glsTaskStatus}
              onChange={(e) => onChange({ glsTaskStatus: e.target.value })}
              className={field}
            />
          </label>
          <label className={label}>
            {t("cformCategory")}
            <SuggestInput
              value={values.carrierCategory}
              onChange={(v) => onChange({ carrierCategory: v })}
              suggestions={GLS_CATEGORY_SUGGESTIONS}
              className={field}
            />
          </label>
        </div>
        <label className={label}>
          {t("cformReason")}
          <SuggestInput
            value={values.carrierReason}
            onChange={(v) => onChange({ carrierReason: v })}
            suggestions={GLS_REASON_SUGGESTIONS}
            className={field}
          />
        </label>
        <div className="flex flex-wrap gap-x-4">
          {flag("warning", t("cformFlagWarning"))}
          {flag("interview", t("cformFlagInterview"))}
          {flag("geo_match", t("cformFlagGeo"))}
        </div>
        <label className={label}>
          {t("cformInfo")}
          <textarea
            value={values.infoRaw}
            onChange={(e) => onChange({ infoRaw: e.target.value })}
            rows={3}
            className={area}
          />
        </label>
        <label className={label}>
          <span>
            {t("cformHandwritten")}{" "}
            <span className="rounded bg-warning/15 px-1 text-warning">{t("cformHandwrittenHint")}</span>
          </span>
          <textarea
            value={values.handwrittenNote}
            onChange={(e) => onChange({ handwrittenNote: e.target.value })}
            rows={2}
            className={area}
          />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={label}>
            {t("cformDeliveredInfo")}
            <input
              type="text"
              value={values.deliveredInfo}
              onChange={(e) => onChange({ deliveredInfo: e.target.value })}
              className={field}
            />
          </label>
          <label className={label}>
            {t("cformGlsDriver")}
            <input
              type="text"
              value={values.glsDriverName}
              onChange={(e) => onChange({ glsDriverName: e.target.value })}
              className={field}
            />
          </label>
        </div>
        <label className={label}>
          {t("cformDeliveryAddress")}
          <textarea
            value={values.deliveryAddress}
            onChange={(e) => onChange({ deliveryAddress: e.target.value })}
            rows={2}
            className={area}
          />
        </label>
      </div>
    </details>
  );
}
