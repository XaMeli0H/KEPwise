// «Списать» (Ausmusterung, спек 6.2): дата, причина, заметка, выручка нетто.
// Вещь уходит из рабочего списка, но остаётся в реестре (10 лет), номер не
// освобождается; ошибку исправляет «Восстановить» с причиной.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { disposeItem } from "@/lib/actions/inventory";
import { INV_DISPOSAL_KEY } from "@/lib/inventory/labels";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { MANUAL_DISPOSAL_REASONS, type ManualDisposalReason } from "@/types/inventory";
import { DateField } from "@/components/ui/date-field";

export function DisposeDialog({ itemId, basePath }: { itemId: string; basePath: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState<ManualDisposalReason | "">("");
  const [day, setDay] = useState(localToday);
  const [note, setNote] = useState("");
  const [proceeds, setProceeds] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) {
      setError(t("invErrReasonMissing"));
      return;
    }
    const raw = proceeds.trim().replace(/\s/g, "").replace(",", ".");
    const amount = raw === "" ? null : /^\d*\.?\d+$/.test(raw) ? Number(raw) : Number.NaN;
    if (amount != null && !Number.isFinite(amount)) {
      setError(t("invErrQuantityInvalid"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await disposeItem(itemId, reason, day || null, note.trim() || null, amount);
        router.replace(basePath, { scroll: false });
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("invDisposeHint")}</p>
      <label className={sheetLabel}>
        {t("invDisposalReason")}
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as ManualDisposalReason)}
          className={sheetField}
          required
        >
          <option value="">{t("invPickReason")}</option>
          {MANUAL_DISPOSAL_REASONS.map((r) => (
            <option key={r} value={r}>
              {t(INV_DISPOSAL_KEY[r])}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className={sheetLabel}>
          {t("invDisposedOn")}
          <DateField value={day} max={localToday()} onChange={(e) => setDay(e.target.value)} className={sheetField} />
        </label>
        <label className={sheetLabel}>
          {t("invProceeds")}
          <input value={proceeds} onChange={(e) => setProceeds(e.target.value)} inputMode="decimal" className={sheetField} />
        </label>
      </div>
      <label className={sheetLabel}>
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invActDispose")} tone="danger" />
    </form>
  );
}
