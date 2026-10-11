// Баннер списка ремонтов: ремонт удалили из его карточки, а часть пунктов регламента не
// откатилась. Карточки больше нет, поэтому список причин показывается здесь, пока человек не
// нажмёт «Понятно». Нечего показывать — ничего не рисует.
"use client";

import { useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { notRevertedKey } from "@/lib/workshop/labels";
import {
  dismissNotReverted,
  notRevertedServerSnapshot,
  notRevertedSnapshot,
  subscribeNotReverted,
} from "@/lib/workshop/not-reverted-flash";

// Снимок без аргументов: React зовёт его сам, хранилище берётся по умолчанию (sessionStorage вкладки).
const snapshot = () => notRevertedSnapshot();

export function RepairDeletedBanner() {
  const { t, tf } = useI18n();
  const points = useSyncExternalStore(subscribeNotReverted, snapshot, notRevertedServerSnapshot);

  if (points.length === 0) return null;

  return (
    <div role="status" className="space-y-1 rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
      <p className="font-semibold">{t("repairDeletedTitle")}</p>
      <p className="font-medium">{t("repairNotRevertedTitle")}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {points.map((n, i) => (
          <li key={`${n.itemId || "counter"}-${i}`}>
            {tf(notRevertedKey(n.why), {
              title: n.kind === "counter" || !n.title ? t("repairResetCounter") : n.title,
            })}
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => dismissNotReverted()} className="min-h-11 text-sm font-medium text-accent">
        {t("repairNotRevertedOk")}
      </button>
    </div>
  );
}
