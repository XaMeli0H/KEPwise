// Отмена ремонта: причина обязательна (спек 3.6). Запчасти вернутся на склад, машина — в
// прежний статус; ремонт остаётся в списке как «Отменён», его можно вернуть. Записанную
// работу вернуть нельзя (в «Новый» она не была) — у неё свой текст, без этого обещания.
"use client";

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { cancelRepair, type NotRevertedPoint } from "@/lib/actions/repairs";
import type { RepairKind } from "@/lib/workshop/repair-stage";
import { Spinner } from "@/components/ui/spinner";

export function RepairCancelDialog({
  repairId,
  kind,
  onClose,
  onNotReverted,
}: {
  repairId: string;
  kind: RepairKind;
  onClose: () => void;
  onNotReverted?: (list: NotRevertedPoint[]) => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(tError("repair_reason_required"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        const r = await cancelRepair({ id: repairId, reason: reason.trim() });
        if (r.notReverted.length > 0) onNotReverted?.(r.notReverted);
        router.refresh();
        onClose();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  // Монтируется только по тапу (после гидратации).
  const backdrop = useBackdropDismiss(pending ? undefined : onClose);
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex h-[100dvh] items-center justify-center bg-black/40 p-4"
      {...backdrop}
    >
      <form
        role="dialog"
        aria-label={t("repairCancelTitle")}
        onSubmit={submit}
        className="w-full max-w-md space-y-3 rounded-2xl bg-card p-4 shadow-lg"
      >
        <h2 className="text-base font-semibold">{t("repairCancelTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t(kind === "recorded" ? "repairCancelRecordedHint" : "repairCancelHint")}</p>
        <label className="block space-y-1 text-xs text-muted-foreground">
          {t("repairCancelReason")}
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            required
            aria-required
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
          />
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="min-h-12 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("repairCancelKeep")}
          </button>
          <button
            type="submit"
            disabled={pending || !reason.trim()}
            aria-busy={pending || undefined}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-danger px-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending && <Spinner />}
            {t("repairCancelConfirm")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
