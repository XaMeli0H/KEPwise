// Архив/восстановление позиции склада (удаления нет — история движений остаётся).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { archiveStockItem, restoreStockItem } from "@/lib/actions/workshop";

export function ArchiveItemButton({ itemId, archived }: { itemId: string; archived: boolean }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  // Отказ — словами, а не тишиной (L, 27.09): кнопка без ответа читалась как «сломалось».
  const [error, setError] = useState<string | null>(null);

  return (
    <>
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          setError(null);
          try {
            const r = archived ? await restoreStockItem(itemId) : await archiveStockItem(itemId);
            if (r.ok) router.refresh();
            else setError(tError(r.error));
          } catch (err) {
            setError(tError(errorCode(err)));
          }
        })
      }
      className="min-h-9 w-full rounded-xl border border-border px-3 text-sm text-muted-foreground disabled:opacity-50"
    >
      {archived ? t("restoreEmployee") : t("maArchive")}
    </button>
    {error && (
      <p role="alert" className="mt-1 text-xs text-danger">
        {error}
      </p>
    )}
    </>
  );
}
