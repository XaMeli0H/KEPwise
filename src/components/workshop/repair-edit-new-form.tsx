// Опечатка в новом ремонте: суть, причина и пробег можно поправить, пока ремонт «Новый».
// База аннулирует старую точку пробега и пишет новую (спек 3.4).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { updateRepair } from "@/lib/actions/repairs";
import { Spinner } from "@/components/ui/spinner";
import type { RepairCause } from "@/types/database";
import { REPAIR_CAUSE_KEY, REPAIR_CAUSES } from "@/lib/workshop/repair-cause";
import { fieldCls, labelCls } from "./repair-done-fields";

export function RepairEditNewForm({
  repairId,
  description: d0,
  odometer: o0,
  cause: c0,
  onClose,
}: {
  repairId: string;
  description: string;
  odometer: number | null;
  cause: RepairCause;
  onClose: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [description, setDescription] = useState(d0);
  const [odometer, setOdometer] = useState(o0 == null ? "" : String(o0));
  const [cause, setCause] = useState<RepairCause>(c0);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || odometer === "") {
      setError(tError("errFieldMissing"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await updateRepair({
          id: repairId,
          description: description.trim(),
          odometer: Math.round(Number(odometer)),
          cause,
        });
        router.refresh();
        onClose();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-xs text-muted-foreground">{t("repairEditNewHint")}</p>
      <label className={labelCls}>
        {t("repairDescription")}
        <input value={description} onChange={(e) => setDescription(e.target.value)} className={fieldCls} required maxLength={2000} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>
          {t("odometer")}
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={odometer}
            onChange={(e) => setOdometer(e.target.value)}
            className={fieldCls}
            required
          />
        </label>
        <label className={labelCls}>
          {t("repairCause")}
          <select value={cause} onChange={(e) => setCause(e.target.value as RepairCause)} className={fieldCls}>
            {REPAIR_CAUSES.map((c) => (
              <option key={c} value={c}>
                {t(REPAIR_CAUSE_KEY[c])}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="min-h-12 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("save")}
        </button>
      </div>
    </form>
  );
}
