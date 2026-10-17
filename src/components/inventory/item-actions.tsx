// Ряд действий карточки вещи (спек 6.2, 8). Каждое действие открывает шторку
// по адресу `?a=…`, «Удалить» — подтверждением.
//
// Inventursperre: пока вещь в снимке открытого пересчёта, состояние вещи
// заморожено (место, количество, статус, списание) — кнопки выключены, а над
// ними сказано, какой пересчёт держит вещь. Правка описания остаётся.
// «Удалить» — только у вещи без истории (canDelete), иначе на её месте «Списать».
"use client";

import Link from "next/link";
import { useState } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { deleteItem } from "@/lib/actions/inventory";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { ItemKind, ItemStatus } from "@/types/inventory";

export function ItemActions({
  itemId,
  kind,
  status,
  lockTitle,
  canDelete,
  canRestore = true,
  canTransfer = false,
  labelApplied,
}: {
  itemId: string;
  kind: ItemKind;
  status: ItemStatus;
  /** Название открытого пересчёта, который держит вещь; null — не держит. */
  lockTitle: string | null;
  canDelete: boolean;
  /** Списанную можно вернуть. Нет — у вещи, переданной в связанную фирму: она жива там. */
  canRestore?: boolean;
  /** Передача в связанную фирму: есть хотя бы одна фирма-получатель с правом правки «Инвентаря». */
  canTransfer?: boolean;
  /** Наклейка уже наклеена: удаление её обессмысливает, скажем об этом в подтверждении. */
  labelApplied: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const leave = useLeave();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const locked = lockTitle !== null;
  const base = `/inventory/${itemId}`;

  const remove = async () => {
    const message = labelApplied ? `${t("invDeleteConfirm")} ${t("invLblStickerWillBreak")}` : t("invDeleteConfirm");
    if (!(await confirm(message, t("delete")))) return;
    setError(null);
    start(async () => {
      try {
        await deleteItem(itemId);
        // Вещи больше нет: шаг назад с её карточки и реестр с отметкой вместо экрана под ней —
        // replace клал реестр в историю второй раз (17.10).
        leave.backTo("/inventory?deleted=1");
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const btn =
    "flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-2 py-1.5 text-center text-sm font-medium transition-transform duration-100 active:scale-[0.98]";
  const off = "pointer-events-none opacity-40";

  const action = (a: string, icon: AppIconName, label: string, tone = "", disabled = locked) => (
    <Link
      prefetch={false}
      replace
      scroll={false}
      href={`${base}?a=${a}`}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : undefined}
      className={`${btn} ${tone} ${disabled ? off : ""}`}
    >
      <AppIcon name={icon} className="size-4 shrink-0" />
      <span className="min-w-0 leading-tight hyphens-auto">{label}</span>
    </Link>
  );

  if (status === "disposed") {
    // Переданная в связанную фирму: «Восстановить» оживило бы её в двух фирмах сразу —
    // вернуть её можно только обратной передачей оттуда (страж базы, 238).
    if (!canRestore) return null;
    return <div className="grid grid-cols-1 gap-2">{action("restore", "refresh", t("invActRestore"), "", false)}</div>;
  }

  return (
    <div className="space-y-2">
      {locked && (
        <p className="flex items-start gap-2 rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          <AppIcon name="lock" className="mt-0.5 size-4 shrink-0" />
          <span>{tf("invLockedBy", { title: lockTitle })}</span>
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {action("move", "swap", t("invActMove"))}
        {kind === "stock" && action("in", "arrowIn", t("invActBookIn"))}
        {kind === "stock" && action("out", "arrowOut", t("invActBookOut"))}
        {kind === "stock" && action("correct", "pencil", t("invActCorrect"))}
        {status === "missing"
          ? action("found", "ok", t("invActMarkFound"))
          : action("missing", "warn", t("invActMarkMissing"))}
        {canTransfer && (
          <Link
            prefetch={false}
            scroll={false}
            href={`${base}?transfer=1`}
            aria-disabled={locked || undefined}
            tabIndex={locked ? -1 : undefined}
            className={`${btn} ${locked ? off : ""}`}
          >
            <AppIcon name="swap" className="size-4 shrink-0" />
            <span className="min-w-0 leading-tight hyphens-auto">{t("lnkTrMenu")}</span>
          </Link>
        )}
        <Link prefetch={false} href={`${base}/edit`} className={btn}>
          <AppIcon name="pencil" className="size-4 shrink-0" />
          <span className="min-w-0 leading-tight hyphens-auto">{t("edit")}</span>
        </Link>
        {canDelete ? (
          <button type="button" onClick={remove} disabled={pending || locked} className={`${btn} text-danger disabled:opacity-40`}>
            <AppIcon name="trash" className="size-4 shrink-0" />
            <span className="min-w-0 leading-tight hyphens-auto">{t("delete")}</span>
          </button>
        ) : (
          action("dispose", "archive", t("invActDispose"), "text-danger")
        )}
      </div>
      {canDelete && <p className="text-xs text-muted-foreground">{t("invDeleteHint")}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {dialog}
    </div>
  );
}
