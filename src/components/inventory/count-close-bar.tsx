"use client";

// «Закрыть и запечатать» (спек 6.3, п. 5) и аннулирование (п. 6).
//
// Кнопка заранее объясняет, чего не хватает: `canClose` из count-logic — те же
// коды и тот же порядок, что у inventory_close_count, а текст — тот же, что
// покажет отказ базы. Закрытие окончательное (решение владельца 9), поэтому
// перед ним — подтверждение с ценой ошибки. Печать не записалась — обзор
// предложит «Поставить печать».
import { useState } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { annulCount, closeCount } from "@/lib/actions/inventory-counts";
import { canClose, type EntryLite, type LineLite, type SignatureLite } from "@/lib/inventory/count-logic";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { CountSheet } from "@/components/inventory/count-sheet";
import { INV_CLOSE_CODE_KEY } from "@/components/inventory/count-labels";

export function CountCloseBar({
  countId,
  lines,
  entries,
  signatures,
}: {
  countId: string;
  lines: LineLite[];
  entries: EntryLite[];
  signatures: SignatureLite[];
}) {
  const { t, tError } = useI18n();
  const leave = useLeave();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const [annulling, setAnnulling] = useState(false);

  const verdict = canClose({ lines, entries, signatures });
  const reason = verdict.ok ? t("invCloseReady") : t(INV_CLOSE_CODE_KEY[verdict.code]);

  const close = async () => {
    if (!verdict.ok) return;
    if (!(await confirm(t("invCloseConfirm"), t("invCloseBtn")))) return;
    setError(null);
    start(async () => {
      try {
        const { sealed } = await closeCount(countId);
        // Печать не записалась — обзор сразу предупредит и предложит «Поставить печать».
        // Экран закрытия — поверх обзора пересчёта: шаг назад и обзор с отметкой вместо него;
        // replace клал обзор в историю второй раз (17.10).
        leave.backTo(`/inventory/counts/${countId}?closed=1${sealed ? "" : "&sealed=0"}`);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className={`text-sm ${verdict.ok ? "text-success" : "text-muted-foreground"}`} role="status">
        {reason}
      </p>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={close}
        disabled={pending || !verdict.ok}
        aria-busy={pending || undefined}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("invCloseBtn")}
      </button>
      <button
        type="button"
        onClick={() => setAnnulling(true)}
        className="w-full text-center text-xs text-danger underline"
      >
        {t("invAnnul")}
      </button>
      {annulling && (
        <CountSheet title={t("invAnnul")} onClose={() => setAnnulling(false)}>
          <AnnulForm countId={countId} />
        </CountSheet>
      )}
      {dialog}
    </section>
  );
}

function AnnulForm({ countId }: { countId: string }) {
  const { t, tError } = useI18n();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await annulCount(countId, reason.trim());
        leave.back(`/inventory/counts/${countId}`, { refresh: true });
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("invAnnulHint")}</p>
      <label className={sheetLabel}>
        {t("invReviewColReason")}
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invAnnul")} tone="danger" />
    </form>
  );
}
