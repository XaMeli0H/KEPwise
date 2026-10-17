// Смена статуса карты (меню «⋯» → «Изменить статус», ?status=1): заблокировать /
// разблокировать / отметить утерянной / в архив. Утеря, блокировка и архив снимают
// держателя — карта физически «не на руках», и в журнал передач ложится возврат
// (setCardStatus). Поэтому при карте на руках — подтверждение с именем держателя.
// «В архив» — для заведённой по ошибке: из списков уходит, передачи остаются.
"use client";

import { useState } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { setCardStatus } from "@/lib/actions/cards";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { FuelCardStatus } from "@/types/database";

/** Статусы, которые снимают держателя с записью возврата (зеркало statusReturnNoteKey). */
const RETURNS_CARD: FuelCardStatus[] = ["blocked", "lost", "archived"];

export function CardStatusButtons({
  cardId,
  status,
  holderName,
  basePath,
}: {
  cardId: string;
  status: FuelCardStatus;
  /** Держатель сейчас; null — карта на базе, подтверждать нечего. */
  holderName: string | null;
  /** Карточка без ?status=1 — куда вернуться после смены. */
  basePath: string;
}) {
  const { t, tf, tError } = useI18n();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);

  const set = async (next: FuelCardStatus) => {
    if (holderName && RETURNS_CARD.includes(next)) {
      if (!(await confirm(tf("fcStatusReturnConfirm", { name: holderName })))) return;
    }
    start(async () => {
      setError(null);
      const r = await setCardStatus(cardId, next).catch((e: unknown) => ({ ok: false, error: errorCode(e) }));
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      // Панель открыта переходом — шаг назад, а не replace (второй экран карты в истории, 17.10).
      leave.back(basePath, { refresh: true });
    });
  };

  const btn = "min-h-11 w-full rounded-xl border border-border px-3 text-sm disabled:opacity-50";

  return (
    <div className="space-y-2">
      {/* Кнопки — по статусу (ночной аудит 27.09). Утерянная карта нашлась — прямой
          путь «в работу», а не «Заблокировать → Разблокировать». У архивной — только
          возврат: «Заблокировать» возвращал её в списки заблокированной. */}
      {status === "blocked" && (
        <button type="button" disabled={pending} onClick={() => set("active")} className={btn}>
          {t("fcUnblock")}
        </button>
      )}
      {status === "active" && (
        <button type="button" disabled={pending} onClick={() => set("blocked")} className={btn}>
          {t("fcBlock")}
        </button>
      )}
      {status === "lost" && (
        <button type="button" disabled={pending} onClick={() => set("active")} className={btn}>
          {t("fcFoundBackToWork")}
        </button>
      )}
      {(status === "active" || status === "blocked") && (
        <button type="button" disabled={pending} onClick={() => set("lost")} className={`${btn} text-danger`}>
          {t("fcMarkLost")}
        </button>
      )}
      {/* Заведённая по ошибке карта: удаления нет (передачи — история), есть архив. */}
      {status === "archived" ? (
        <button type="button" disabled={pending} onClick={() => set("active")} className={btn}>
          {t("activate")}
        </button>
      ) : (
        <>
          <button type="button" disabled={pending} onClick={() => set("archived")} className={btn}>
            {t("fcArchive")}
          </button>
          <p className="text-xs text-muted-foreground">{t("fcArchiveHint")}</p>
        </>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
