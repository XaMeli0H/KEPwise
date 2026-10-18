"use client";

// Секция «Документ Auftraggeber» (раскрывается): поля Task Report и Paketdaten. Термины Auftraggeber
// не переводятся (docs/i18n-glossary.md). Рукописная пометка — с напоминанием проверить.
import { useI18n } from "@/lib/i18n/context";
import { DateTimeField } from "@/components/ui/date-time-field";
import { CLIENT_CATEGORY_SUGGESTIONS, CLIENT_REASON_SUGGESTIONS } from "@/lib/complaints/reason-map";
import type { ClientFlags } from "@/types/database";
import { SuggestInput } from "./suggest-input";

export type ClientDocValues = {
  clientTaskNo: string;
  /** Fälligkeit — местная минута `YYYY-MM-DDTHH:mm` или пусто. */
  documentDue: string;
  clientTaskStatus: string;
  carrierCategory: string;
  carrierReason: string;
  clientFlags: ClientFlags;
  infoRaw: string;
  handwrittenNote: string;
  deliveredInfo: string;
  deliveryAddress: string;
  clientDriverName: string;
};

export function hasClientDocData(v: ClientDocValues): boolean {
  return Boolean(
    v.clientTaskNo || v.documentDue || v.clientTaskStatus || v.carrierCategory || v.carrierReason || v.infoRaw ||
      v.handwrittenNote || v.deliveredInfo || v.deliveryAddress || v.clientDriverName ||
      Object.values(v.clientFlags).some(Boolean),
  );
}

export function ClientDocumentFields({
  values,
  onChange,
  field,
  label,
  defaultOpen,
  taskNotice,
}: {
  values: ClientDocValues;
  onChange: (patch: Partial<ClientDocValues>) => void;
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
  const flag = (key: keyof ClientFlags, text: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={Boolean(values.clientFlags[key])}
        onChange={(e) => onChange({ clientFlags: { ...values.clientFlags, [key]: e.target.checked } })}
        className="size-5"
      />
      {text}
    </label>
  );
  return (
    <details open={defaultOpen} className="group rounded-xl border border-border p-3">
      <summary className="cursor-pointer list-none text-sm font-medium">
        <span className="inline-block transition-transform group-open:rotate-90">›</span> {t("cformClientDoc")}
      </summary>
      <div className="mt-3 space-y-3">
        <label className={label}>
          {t("cformTaskNo")}
          <input
            type="text"
            value={values.clientTaskNo}
            onChange={(e) => onChange({ clientTaskNo: e.target.value })}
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
            {t("cformClientStatus")}
            <input
              type="text"
              value={values.clientTaskStatus}
              onChange={(e) => onChange({ clientTaskStatus: e.target.value })}
              className={field}
            />
          </label>
          <label className={label}>
            {t("cformCategory")}
            <SuggestInput
              value={values.carrierCategory}
              onChange={(v) => onChange({ carrierCategory: v })}
              suggestions={CLIENT_CATEGORY_SUGGESTIONS}
              className={field}
            />
          </label>
        </div>
        <label className={label}>
          {t("cformReason")}
          <SuggestInput
            value={values.carrierReason}
            onChange={(v) => onChange({ carrierReason: v })}
            suggestions={CLIENT_REASON_SUGGESTIONS}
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
            {t("cformClientDriver")}
            <input
              type="text"
              value={values.clientDriverName}
              onChange={(e) => onChange({ clientDriverName: e.target.value })}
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
