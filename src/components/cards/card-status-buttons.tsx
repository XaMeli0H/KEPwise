// Смена статуса карты: заблокировать / разблокировать / отметить утерянной.
// Утеря и блокировка снимают держателя — карта физически «не на руках».
// «В архив» — для заведённой по ошибке: из списков уходит, передачи остаются.
"use client";

import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { setCardStatus } from "@/lib/actions/cards";
import type { FuelCardStatus } from "@/types/database";

export function CardStatusButtons({
  cardId,
  status,
}: {
  cardId: string;
  status: FuelCardStatus;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();

  const set = (next: FuelCardStatus) =>
    start(async () => {
      const r = await setCardStatus(cardId, next);
      if (r.ok) router.refresh();
    });

  const btn = "min-h-11 flex-1 rounded-xl border border-border px-3 text-sm disabled:opacity-50";

  return (
    <div className="flex gap-2">
      {status === "blocked" ? (
        <button type="button" disabled={pending} onClick={() => set("active")} className={btn}>
          {t("fcUnblock")}
        </button>
      ) : (
        <button type="button" disabled={pending} onClick={() => set("blocked")} className={btn}>
          {t("fcBlock")}
        </button>
      )}
      {status !== "lost" && status !== "archived" && (
        <button
          type="button"
          disabled={pending}
          onClick={() => set("lost")}
          className={`${btn} text-danger`}
        >
          {t("fcMarkLost")}
        </button>
      )}
      {/* Заведённая по ошибке карта: удаления нет (передачи — история), есть архив. */}
      {status === "archived" ? (
        <button type="button" disabled={pending} onClick={() => set("active")} className={btn}>
          {t("activate")}
        </button>
      ) : (
        <button type="button" disabled={pending} onClick={() => set("archived")} className={btn} title={t("fcArchiveHint")}>
          {t("fcArchive")}
        </button>
      )}
    </div>
  );
}
