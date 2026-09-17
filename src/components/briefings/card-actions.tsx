"use client";

// Кнопки карточки инструктажа — три обратных пути по цене ошибки (§ 7 спека):
// черновик без подписей удаляется целиком; ошибка, замеченная после закрытия,
// лечится аннулированием; отдельная подпись отменяется в обходе.
//
// Показываем только то, что состояние записи реально позволяет: закрытую
// ведомость стражи базы править не дадут, и кнопка, ведущая к отказу, — это
// обещание, которого интерфейс не сдержит.
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { annulBriefing, deleteDraftBriefing, recomposeParticipants } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { CloseDialog, type CloseDialogLabels } from "./close-dialog";
import type { BriefingCategory, BriefingStatus } from "@/types/database";

export interface CardActionLabels {
  round: string;
  close: string;
  exportNachweis: string;
  recompose: string;
  annul: string;
  annulReason: string;
  delete: string;
  confirm: string;
  cancel: string;
  closeDialog: CloseDialogLabels;
}

export function BriefingCardActions({
  briefingId,
  status,
  category,
  canEdit,
  pendingCount,
  aliveCount,
  hasSignatures,
  labels,
}: {
  briefingId: string;
  status: BriefingStatus;
  category: BriefingCategory;
  canEdit: boolean;
  /** Живые строки ведомости (без отменённых подписей) — для шага закрытия. */
  aliveCount: number;
  pendingCount: number;
  /** Есть ли хоть одна подпись, бумага, отметка отсутствия или отмена. */
  hasSignatures: boolean;
  labels: CardActionLabels;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [annulling, setAnnulling] = useState(false);
  const [reason, setReason] = useState("");

  const isDraft = status === "draft";
  const btn = "min-h-10 rounded-xl border border-border px-3 text-sm";

  function run(fn: () => Promise<unknown>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        router.refresh();
        after?.();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Link
          href={`/compliance-management/briefings/${briefingId}/round`}
          className="min-h-10 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground"
        >
          {labels.round}
        </Link>

        {canEdit && isDraft && (
          <>
            <button type="button" className={btn} onClick={() => setClosing((v) => !v)}>
              {labels.close}
            </button>
            <button
              type="button"
              className={btn}
              disabled={pending}
              onClick={() => run(() => recomposeParticipants({ briefingId }))}
            >
              {labels.recompose}
            </button>
          </>
        )}

        {/* Выгрузка — обычной ссылкой <a>, не <Link>: на /api/ клиентская
            навигация исполняет роут дважды, а каждый вызов пишет строку в
            журнал выгрузок и кладёт файл в бакет (грабля из аудита топлива).
            Черновик роут не отдаёт: состав ещё меняется, и такой «Nachweis»
            завтра был бы другим. */}
        {status !== "draft" && (
          <a
            href={`/api/reports/briefing?briefing=${briefingId}`}
            className={btn}
            rel="nofollow"
          >
            {labels.exportNachweis}
          </a>
        )}

        {canEdit && status !== "annulled" && (
          <button type="button" className={btn} onClick={() => setAnnulling((v) => !v)}>
            {labels.annul}
          </button>
        )}

        {canEdit && isDraft && !hasSignatures && (
          <button
            type="button"
            className={`${btn} text-danger`}
            disabled={pending}
            onClick={() =>
              run(() => deleteDraftBriefing({ briefingId }), () =>
                router.push("/compliance-management/briefings"),
              )
            }
          >
            {labels.delete}
          </button>
        )}
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      {annulling && (
        <div className="flex items-center gap-2 rounded-2xl border border-dashed border-border p-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={labels.annulReason}
            className="min-h-9 flex-1 rounded-lg border border-border bg-background px-2 text-sm"
          />
          <button
            type="button"
            disabled={pending || !reason.trim()}
            onClick={() =>
              run(() => annulBriefing({ briefingId, reason: reason.trim() }), () => setAnnulling(false))
            }
            className="min-h-9 shrink-0 rounded-lg bg-danger px-3 text-xs font-medium text-white disabled:opacity-50"
          >
            {labels.confirm}
          </button>
        </div>
      )}

      {closing && (
        <CloseDialog
          briefingId={briefingId}
          category={category}
          pendingCount={pendingCount}
          aliveCount={aliveCount}
          labels={labels.closeDialog}
          onClose={() => setClosing(false)}
        />
      )}
    </div>
  );
}
