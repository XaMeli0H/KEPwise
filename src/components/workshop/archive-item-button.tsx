// Архив/восстановление позиции склада (удаления нет — история движений остаётся).
"use client";

import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { archiveStockItem, restoreStockItem } from "@/lib/actions/workshop";

export function ArchiveItemButton({ itemId, archived }: { itemId: string; archived: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = archived ? await restoreStockItem(itemId) : await archiveStockItem(itemId);
          if (r.ok) router.refresh();
        })
      }
      className="min-h-9 w-full rounded-xl border border-border px-3 text-sm text-muted-foreground disabled:opacity-50"
    >
      {archived ? t("restoreEmployee") : t("maArchive")}
    </button>
  );
}
