// src/components/complaints/status-form.tsx
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { updateComplaint } from "@/lib/actions/complaints";
import type { ComplaintGlsStatus, ComplaintInternalStatus } from "@/types/database";

export function StatusForm({
  id,
  gls,
  internal,
}: {
  id: string;
  gls: ComplaintGlsStatus;
  internal: ComplaintInternalStatus;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [g, setG] = useState<ComplaintGlsStatus>(gls);
  const [i, setI] = useState<ComplaintInternalStatus>(internal);
  // Отказ сохранения раньше глотался (`catch {}`): статус на экране менялся,
  // а в базе нет — человек уходил уверенным, что жалоба закрыта.
  const [error, setError] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";

  const save = () => {
    setError(null);
    start(async () => {
      try {
        await updateComplaint({ id, glsStatus: g, internalStatus: i });
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("complaintGls")}
          <select value={g} onChange={(e) => setG(e.target.value as ComplaintGlsStatus)} className={field}>
            <option value="open">{t("glsOpen")}</option>
            <option value="submitted">{t("glsSubmitted")}</option>
            <option value="accepted">{t("glsAccepted")}</option>
            <option value="rejected">{t("glsRejected")}</option>
          </select>
        </label>
        <label className={label}>
          {t("complaintInternal")}
          <select value={i} onChange={(e) => setI(e.target.value as ComplaintInternalStatus)} className={field}>
            <option value="open">{t("repairOpen")}</option>
            <option value="in_progress">{t("repairInProgress")}</option>
            <option value="resolved">{t("repairDone")}</option>
          </select>
        </label>
      </div>
      <button
        type="button"
        onClick={save}
        disabled={pending}
        className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  );
}
