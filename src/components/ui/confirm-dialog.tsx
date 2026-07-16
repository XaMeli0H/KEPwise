"use client";

// Стилизованное подтверждение вместо системного window.confirm() (выбивался из
// дизайна PWA). API повторяет нативный: `await confirm(message)` → Promise<boolean>.
// Использование:
//   const { confirm, dialog } = useConfirm();
//   onClick={async () => { if (!(await confirm(t("..."))) ) return; ...doAction }}
//   return (<> ...кнопка... {dialog} </>);

import { useCallback, useState } from "react";
import { useI18n } from "@/lib/i18n/context";

type Pending = { message: string; resolve: (v: boolean) => void };

export function useConfirm() {
  const { t } = useI18n();
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback(
    (message: string) => new Promise<boolean>((resolve) => setPending({ message, resolve })),
    [],
  );

  const settle = (value: boolean) => {
    setPending((p) => {
      p?.resolve(value);
      return null;
    });
  };

  const dialog = pending ? (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-3 sm:items-center"
      onClick={() => settle(false)}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-4 shadow-lg pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm text-foreground">{pending.message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => settle(false)}
            className="min-h-9 rounded-lg border border-border px-3 text-sm text-muted-foreground hover:bg-muted"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => settle(true)}
            className="min-h-9 rounded-lg bg-danger px-3 text-sm font-medium text-white hover:opacity-90"
          >
            {t("confirm")}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return { confirm, dialog };
}
