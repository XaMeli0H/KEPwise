// Отмена ошибочной передачи карты (ссылка «Отменить запись» у последней записи «Истории»,
// ?void=1). Решение владельца 28.09: журнал append-only — запись остаётся зачёркнутой, с
// причиной и автором; подписи на месте. Отменяется только последняя неотменённая запись,
// карта возвращается к прежнему держателю (или на базу). Кто станет держателем — видно
// ДО нажатия, как и то, что отмену отменить нельзя (исправление — новой передачей).
"use client";

import { useState } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { voidCardHandover } from "@/lib/actions/cards";
import { VOID_REASON_MAX } from "@/lib/cards/corrections";
import type { VoidableHandover } from "@/lib/cards/query";

export function CardVoidForm({
  handover,
  basePath,
  dateLabel,
}: {
  handover: VoidableHandover;
  basePath: string;
  /** Дата записи, уже отформатированная сервером в локали человека. */
  dateLabel: string;
}) {
  const { t, tf, tError } = useI18n();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const what = tf(handover.action === "issued" ? "fcVoidWhatIssued" : "fcVoidWhatReturned", {
    name: handover.employeeName ?? "—",
    date: dateLabel,
  });
  const after = handover.holderAfterName
    ? tf("fcVoidAfterHolder", { name: handover.holderAfterName })
    : t("fcVoidAfterBase");

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await voidCardHandover(handover.id, reason).catch((e: unknown) => ({
        ok: false as const,
        error: errorCode(e),
      }));
      if (!r.ok) {
        setError(tError(r.error ?? "error"));
        return;
      }
      // Панель открыта переходом — шаг назад, а не replace (второй экран карты в истории, 17.10).
      leave.back(basePath, { refresh: true });
    });

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{what}</p>
      <p className="text-sm text-muted-foreground">{after}</p>
      {handover.isReplacement && <p className="text-sm text-warning">{t("fcVoidReplacement")}</p>}
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">{t("fcVoidReason")}</span>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={VOID_REASON_MAX}
          rows={3}
          placeholder={t("fcVoidReasonPlaceholder")}
          className="w-full rounded-xl border border-border bg-background p-3 text-base"
        />
      </label>
      <p className="text-xs text-muted-foreground">{t("fcVoidHint")}</p>
      {/* Заранее, до нажатия (QA 28.09, U3): отмена окончательна, «вернуть как было» — только
          новой передачей в «Передаче карт» под подпись водителя. */}
      <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">{t("fcVoidFinal")}</p>
      <button
        type="button"
        disabled={pending || !reason.trim()}
        onClick={submit}
        className="min-h-11 w-full rounded-xl border border-danger px-3 text-sm font-medium text-danger disabled:opacity-50"
      >
        {t("fcVoidHandover")}
      </button>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
