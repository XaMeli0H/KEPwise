"use client";

import Link from "next/link";
import { useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { OdometerTraceBadge } from "@/components/fleet/odometer-trace-badge";
import { ActOdometerFix } from "@/components/fleet/act-odometer-fix";
import type { VehicleHistoryEvent } from "@/lib/fleet/history";

const PREVIEW_COUNT = 5;

/**
 * Секция «История» в карточке авто: 5 последних событий (обходы, смены водителя,
 * повреждения, ремонты, пробег — с автором), остальные раскрываются кнопкой.
 * События приходят с сервера уже локализованными.
 *
 * С 23.10 (решение владельца) отдельного блока «Передачи» в карточке нет: акты выдачи и
 * возврата — строки этой же ленты (стрелка направления, «Депо → имя», ссылка на акт), а
 * карандаш исправления пробега акта (221, только админ) стоит у такой строки справа.
 */
export function VehicleHistorySection({
  events,
  title,
  showAllLabel,
  showReportLinks,
  reportLinkAriaLabel,
  emptyLabel,
  canCorrect = false,
}: {
  events: VehicleHistoryEvent[];
  title: string;
  showAllLabel: string;
  // Маршрут отчёта с 11.09 открыт на чтение (hasModuleAccess("fleet")):
  // подписанный акт — документ, а не действие. Флаг остаётся на случай роли,
  // которой автопарк закрыт целиком.
  showReportLinks: boolean;
  reportLinkAriaLabel: string;
  /** Что показать вместо списка при нуле событий — «Записей пока нет», не прочерк. */
  emptyLabel: string;
  /** Право исправить пробег акта — только админ фирмы (владелец 05.10; гард действия тот же). */
  canCorrect?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? events : events.slice(0, PREVIEW_COUNT);

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{title}</p>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <>
          <ul className="space-y-3">
            {shown.map((e, i) => {
              const withPencil = Boolean(canCorrect && e.handoverId && e.odometerCorrectable);
              const row = (
              <div className={`flex gap-3 ${withPencil ? "pr-11" : ""}`}>
                <AppIcon
                  name={e.icon}
                  className={`mt-0.5 size-5 shrink-0 ${e.tone === "success" ? "text-success" : e.tone === "danger" ? "text-danger" : "text-muted-foreground"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate font-medium">
                      {e.href ? (
                        <Link prefetch={false} href={e.href} className="underline-offset-2 hover:underline">
                          {e.title}
                        </Link>
                      ) : (
                        e.title
                      )}
                    </p>
                    <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
                      {e.reportUrl && showReportLinks && (
                        <a
                          href={e.reportUrl}
                          target="_blank"
                          rel="noopener"
                          aria-label={e.reportLabel ?? reportLinkAriaLabel}
                          className="inline-flex items-center gap-1 rounded-lg border border-border px-1.5 py-0.5 text-[11px] normal-case"
                        >
                          <AppIcon name="file" className="size-3" />
                        </a>
                      )}
                      {e.date}
                    </span>
                  </div>
                  {(e.detail || e.author || e.trace) && (
                    <p className="truncate text-xs text-muted-foreground">
                      {e.detail}
                      {e.detail && e.author ? " · " : ""}
                      {e.author && (
                        <>
                          <AppIcon name="user" className="inline size-3 -translate-y-px" /> {e.author}
                        </>
                      )}
                      {e.trace && (
                        <span className="ml-1.5">
                          <OdometerTraceBadge trace={e.trace} />
                        </span>
                      )}
                    </p>
                  )}
                </div>
              </div>
              );
              // Карандаш лежит поверх правого края строки (место под него — pr-11 выше);
              // обёртка внутри <li>, чтобы список оставался валидным HTML.
              return (
                <li key={i}>
                  {withPencil ? <ActOdometerFix handoverId={e.handoverId!}>{row}</ActOdometerFix> : row}
                </li>
              );
            })}
          </ul>
          {!expanded && events.length > PREVIEW_COUNT && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="mt-3 w-full rounded-xl border border-border px-3 py-2 text-sm font-medium text-muted-foreground transition hover:bg-muted"
            >
              {showAllLabel}
            </button>
          )}
        </>
      )}
    </section>
  );
}
