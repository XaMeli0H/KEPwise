"use client";

// «Удалить» позицию склада (29.10, решение владельца): только когда на складе 0. Под
// капотом — архив: журнал движений и партии остаются, вернуть можно из «Архив» внизу
// склада. Подтверждение — на месте, а не окном поверх: шторка позиции лежит выше окна
// подтверждения (z-[90] против z-[80]), и оно открывалось бы под ней.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { deleteStockItem } from "@/lib/actions/workshop";
import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";

export function DeleteStockItem({
  itemId,
  name,
  balance,
  onDone,
}: {
  itemId: string;
  name: string;
  /** Остаток позиции; не 0 — кнопка неактивна и объясняет почему. */
  balance: number;
  /** После удаления (шторка закрывается); без него — только перечитать экран. */
  onDone?: () => void;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const empty = balance === 0;

  const run = () =>
    start(async () => {
      setError(null);
      try {
        const r = await deleteStockItem(itemId);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        router.refresh();
        onDone?.();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });

  if (asking) {
    return (
      <div role="alertdialog" aria-label={t("delete")} className="col-span-2 space-y-3 rounded-xl border border-danger/40 bg-danger/5 p-3">
        <p className="text-sm">{tf("wsDeleteItemConfirm", { name })}</p>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setAsking(false);
              setError(null);
            }}
            disabled={pending}
            className="min-h-11 flex-1 rounded-full bg-foreground/[0.08] px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={run}
            disabled={pending}
            aria-busy={pending || undefined}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-red-600 px-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending && <Spinner />}
            {t("delete")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setAsking(true)}
        disabled={!empty}
        aria-describedby={empty ? undefined : `ws-del-hint-${itemId}`}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm font-medium text-danger disabled:text-muted-foreground disabled:opacity-60"
      >
        <AppIcon name="trash" className="size-4.5 shrink-0" />
        {t("delete")}
      </button>
      {!empty && (
        <p id={`ws-del-hint-${itemId}`} className="mt-1 text-center text-xs text-muted-foreground">
          {t("wsDeleteItemNeedZero")}
        </p>
      )}
    </div>
  );
}
