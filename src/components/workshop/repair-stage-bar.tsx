// Этапы ремонта и кнопки перехода. Кнопки рисуются строго по `repairActions` (считает сервер),
// у каждого разрушающего действия виден обратный путь: шаг назад, «Убрать», отмена с
// причиной, «Вернуть из отмены». Двойной клик не пишет дважды (useGuardedSubmit).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { deleteRepair, restoreRepair, setRepairStage, type NotRevertedPoint } from "@/lib/actions/repairs";
import { REPAIR_STAGE_KEY as STAGE_KEY, notRevertedKey } from "@/lib/workshop/labels";
import { stashNotReverted } from "@/lib/workshop/not-reverted-flash";
import { nextStage, prevStage, type RepairActions, type RepairKind, type RepairStage } from "@/lib/workshop/repair-stage";
import type { ResetChoiceRow, PlanState } from "@/lib/workshop/repair-ui";
import type { RepairCause } from "@/types/database";
import { RepairCancelDialog } from "./repair-cancel-dialog";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { RepairCompleteForm, type CompleteInitial } from "./repair-complete-form";
import { RepairEditNewForm } from "./repair-edit-new-form";

const STEPS: RepairStage[] = ["new", "in_progress", "done"];

export type CompleteFormProps = {
  /** Итоговый пробег по умолчанию. */
  odometer: number;
  minOdometer?: number;
  /** Показание трекера машины для итогового пробега и текущий пробег машины (подсказка о скачке). */
  prefill?: OdometerPrefill;
  currentOdometer?: number;
  timezone?: string | null;
  orgToday: string;
  initial?: CompleteInitial;
  choices: ResetChoiceRow[];
  planState: PlanState;
  /** Повторное завершение: пункты прошлого круга, чья точка с тех пор новее этого ремонта. */
  staleTitles?: string[];
};

export function RepairStageBar({
  repairId,
  status,
  kind,
  actions,
  canEditNew,
  basics,
  complete,
  stageDates,
}: {
  repairId: string;
  status: RepairStage;
  kind: RepairKind;
  actions: RepairActions;
  /** «Новый» и есть право мастерской: можно поправить суть и пробег. */
  canEditNew: boolean;
  basics: { description: string; odometer: number | null; cause: RepairCause };
  complete: CompleteFormProps;
  /** Когда ремонт вошёл в этап (уже отформатировано): подпись под точкой трека. */
  stageDates?: Partial<Record<RepairStage, string>>;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"complete" | "edit" | "money" | "editNew" | "cancel" | null>(null);
  const [notReverted, setNotReverted] = useState<NotRevertedPoint[]>([]);

  const next = nextStage(status);
  const prev = prevStage(status, kind);
  const stageName = (s: RepairStage) => t(STAGE_KEY[s]);

  const run = (fn: () => Promise<void>) => {
    setError(null);
    start(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const forward = () => {
    if (next === "done") {
      setPanel("complete");
      return;
    }
    if (next) run(async () => void (await setRepairStage({ id: repairId, stage: next })));
  };

  const stepBack = async () => {
    if (!prev) return;
    const msg =
      tf("repairStepBackHint", { stage: stageName(prev) }) +
      (status === "done" ? `\n\n${t("repairStepBackDoneHint")}` : "");
    if (!(await confirm(msg, tf("repairStepBack", { stage: stageName(prev) })))) return;
    run(async () => {
      const r = await setRepairStage({ id: repairId, stage: prev });
      setNotReverted(r.notReverted);
    });
  };

  const restore = async () => {
    if (!(await confirm(t("repairRestoreHint"), t("repairRestore")))) return;
    run(() => restoreRepair(repairId));
  };

  const remove = async () => {
    const msg = kind === "recorded" ? t("repairDeleteRecordedConfirm") : t("repairDeleteConfirm");
    if (!(await confirm(msg, t("delete")))) return;
    setError(null);
    start(async () => {
      try {
        const r = await deleteRepair(repairId);
        // Карточки удалённого ремонта больше нет (после действия она отвечает 404), поэтому
        // уходим к списку сразу, а «что не откатилось» показывает баннер списка: кладём
        // список до перехода (пустой — стирает прежний, баннера не будет). Без хвостов —
        // шаг назад туда, откуда открыли карточку (список с фильтрами, склад, машина): replace
        // клал в историю второй список подряд, и первое «Назад» стояло на месте (17.10). С
        // хвостами — сразу в список, где их показывает баннер. Удалённый ремонт «назад» не вернёт.
        stashNotReverted(r.notReverted);
        if (r.notReverted.length > 0) leave.returnTo("/workshop/repairs", { unknown: "backTo" });
        else leave.back("/workshop/repairs", { refresh: true });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const btnPrimary =
    "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50";
  const btnSecondary =
    "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-medium transition-transform duration-100 active:scale-[0.98] disabled:opacity-50";
  const btnDanger =
    "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-medium text-danger transition-transform duration-100 active:scale-[0.98] disabled:opacity-50";

  const hasButtons =
    actions.advance ||
    actions.stepBack ||
    actions.cancel ||
    actions.restore ||
    actions.delete ||
    actions.editDone ||
    actions.editMoney ||
    canEditNew;

  return (
    <div className="space-y-3">
      {status === "cancelled" ? (
        <p className="inline-flex rounded-full bg-danger/10 px-3 py-1 text-sm font-semibold text-danger">
          {stageName("cancelled")}
        </p>
      ) : (
        // Трек: три точки на линии. Пройденный этап — зелёная галочка, текущий — крупная синяя
        // точка, будущий — пустая; под подписью дата перехода из журнала этапов.
        <ol aria-label={t("repairStagesAria")} className="flex items-start px-1">
          {STEPS.map((s, i) => {
            const idx = STEPS.indexOf(status);
            const state = i < idx ? "past" : i === idx ? "current" : "future";
            return (
              <li
                key={s}
                aria-current={state === "current" ? "step" : undefined}
                className="relative flex min-w-0 flex-1 flex-col items-center text-center"
              >
                {i > 0 && (
                  <span
                    aria-hidden
                    className={`absolute right-1/2 top-[9px] h-0.5 w-full -translate-y-1/2 ${
                      state === "future" ? "bg-border" : "bg-success"
                    }`}
                  />
                )}
                <span
                  aria-hidden
                  className={`relative z-10 flex size-[18px] items-center justify-center rounded-full text-[11px] font-bold leading-none ${
                    state === "current"
                      ? "bg-accent text-accent-foreground ring-4 ring-accent/25"
                      : state === "past"
                        ? "bg-success text-white"
                        : "border-2 border-border bg-[var(--background)]"
                  }`}
                >
                  {state === "past" ? "✓" : ""}
                </span>
                <span
                  className={`mt-1.5 max-w-full truncate px-1 text-xs ${
                    state === "current"
                      ? "font-semibold text-foreground"
                      : state === "past"
                        ? "font-medium text-success"
                        : "text-muted-foreground"
                  }`}
                >
                  {stageName(s)}
                </span>
                {state !== "future" && stageDates?.[s] && (
                  <span className="text-[11px] tabular-nums text-muted-foreground">{stageDates[s]}</span>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {notReverted.length > 0 && (
        <div role="status" className="space-y-1 rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
          <p className="font-medium">{t("repairNotRevertedTitle")}</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {notReverted.map((n, i) => (
              <li key={`${n.itemId || "counter"}-${i}`}>
                {tf(notRevertedKey(n.why), {
                  title: n.kind === "counter" || !n.title ? t("repairResetCounter") : n.title,
                })}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setNotReverted([])} className="min-h-11 text-sm font-medium text-accent">
            {t("repairNotRevertedOk")}
          </button>
        </div>
      )}

      {panel === "complete" && (
        <RepairCompleteForm
          repairId={repairId}
          mode="complete"
          {...complete}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "money" && (
        <RepairCompleteForm repairId={repairId} mode="money" kind={kind} {...complete} onClose={() => setPanel(null)} />
      )}
      {panel === "edit" && (
        <RepairCompleteForm
          repairId={repairId}
          mode="edit"
          description={basics.description}
          kind={kind}
          {...complete}
          onClose={() => setPanel(null)}
          onNotReverted={setNotReverted}
        />
      )}
      {panel === "editNew" && (
        <RepairEditNewForm
          repairId={repairId}
          description={basics.description}
          odometer={basics.odometer}
          cause={basics.cause}
          onClose={() => setPanel(null)}
        />
      )}

      {/* Завершённый ремонт закрыт (253): данные и запчасти — только просмотр. */}
      {status === "done" && kind === "repair" && (
        <p className="rounded-xl border border-border bg-background p-3 text-xs text-muted-foreground">
          {t(actions.stepBack ? "repairDoneClosedHint" : "repairDoneClosedNoBack")}
        </p>
      )}

      {hasButtons && panel !== "complete" && panel !== "edit" && panel !== "money" && panel !== "editNew" && (
        <div className="space-y-2">
          {actions.advance && next && (
            <button type="button" onClick={forward} disabled={pending} aria-busy={pending || undefined} className={btnPrimary}>
              {pending && <Spinner />}
              {next === "done" ? t("repairComplete") : t("repairStart")}
            </button>
          )}
          {actions.editDone && (
            <button type="button" onClick={() => setPanel("edit")} disabled={pending} className={btnSecondary}>
              {t("repairEditDone")}
            </button>
          )}
          {actions.editMoney && (
            <button type="button" onClick={() => setPanel("money")} disabled={pending} className={btnSecondary}>
              {t("repairEditMoney")}
            </button>
          )}
          {canEditNew && (
            <button type="button" onClick={() => setPanel("editNew")} disabled={pending} className={btnSecondary}>
              {t("repairEditNew")}
            </button>
          )}
          {actions.stepBack && prev && (
            <button type="button" onClick={stepBack} disabled={pending} className={btnSecondary}>
              {tf("repairStepBack", { stage: stageName(prev) })}
            </button>
          )}
          {actions.restore && (
            <button type="button" onClick={restore} disabled={pending} className={btnPrimary}>
              {pending && <Spinner />}
              {t("repairRestore")}
            </button>
          )}
          {actions.cancel && (
            <button type="button" onClick={() => setPanel("cancel")} disabled={pending} className={btnDanger}>
              {t("repairCancelBtn")}
            </button>
          )}
          {actions.delete && (
            <button type="button" onClick={remove} disabled={pending} className={btnDanger}>
              {t("delete")}
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      {panel === "cancel" && <RepairCancelDialog repairId={repairId} kind={kind} onClose={() => setPanel(null)} onNotReverted={setNotReverted} />}
      {dialog}
    </div>
  );
}
