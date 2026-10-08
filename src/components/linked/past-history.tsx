"use client";

// Блок «Прошлая история» в карточке машины и вещи (спек § «Блок «Прошлая история»»).
// Отрезки — факт из журнала передач (`loadPastHistory`): «до 07.10.2026 — фирма “А”»,
// «07.10–20.10 — фирма “Б”», у архивной карточки — хвост «с 20.10 — фирма “Б”». Кнопка
// «Открыть в фирме …» — только где сервер сказал `canOpen` (собственное членство с
// правом); иначе — один текст. Нажатие спрашивает окном приложения, затем действие
// переключает фирму и открывает запись В ТОЙ фирме (`recordId` отрезка).
import { useTransition } from "react";
import { openRecordInOtherCompany } from "@/lib/actions/linked-records";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import type { PastSegment } from "@/lib/linked/logic";
import type { TransferKind } from "@/lib/linked/types";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { AppIcon } from "@/components/ui/app-icon";

export function PastHistory({
  kind,
  segments,
  className = "",
}: {
  kind: TransferKind;
  segments: PastSegment[];
  /** Отступ снаружи — по раскладке карточки (у машины блоки стоят с `mb-4`). */
  className?: string;
}) {
  const { t, tf, locale } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  if (segments.length === 0) return null;
  // Дни журнала — уже в поясе фирмы (YYYY-MM-DD); печатаем как есть, без второго сдвига.
  const day = (d: string) => formatDate(`${d}T12:00:00Z`, "UTC", locale);
  const line = (s: PastSegment) =>
    s.ongoing
      ? tf("lnkPastSince", { from: s.from ? day(s.from) : "", name: s.companyName })
      : s.from
        ? tf("lnkPastRange", { from: day(s.from), to: day(s.to), name: s.companyName })
        : tf("lnkPastUntil", { to: day(s.to), name: s.companyName });

  return (
    <section className={`rounded-2xl bg-card p-4 shadow-sm ${className}`}>
      <p className="text-sm font-semibold">
        <AppIcon name="swap" className="inline size-4 -translate-y-px" /> {t("lnkPastTitle")}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{t("lnkPastHint")}</p>
      <ul className="mt-2 divide-y divide-border">
        {segments.map((s, i) => (
          <li key={`${s.recordId ?? "x"}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0 break-words">{line(s)}</span>
            {s.canOpen && s.recordId && (
              <button
                type="button"
                disabled={pending}
                onClick={async () => {
                  if (!(await confirm(tf("lnkPastOpenAsk", { name: s.companyName }), t("lnkSwitchGo")))) return;
                  const recordId = s.recordId;
                  if (recordId) start(() => openRecordInOtherCompany(kind, recordId));
                }}
                className="min-h-9 shrink-0 rounded-lg border border-border px-3 text-xs font-medium text-accent hover:bg-muted disabled:opacity-50"
              >
                {tf("lnkPastOpen", { name: s.companyName })}
              </button>
            )}
          </li>
        ))}
      </ul>
      {dialog}
    </section>
  );
}
