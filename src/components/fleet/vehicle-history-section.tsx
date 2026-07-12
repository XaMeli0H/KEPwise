"use client";

import { useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import type { VehicleHistoryEvent } from "@/lib/fleet/history";

const PREVIEW_COUNT = 5;

/**
 * Секция «История» в карточке авто: 5 последних событий (обходы, смены водителя,
 * повреждения, ремонты, пробег — с автором), остальные раскрываются кнопкой.
 * События приходят с сервера уже локализованными.
 */
export function VehicleHistorySection({
  events,
  title,
  showAllLabel,
}: {
  events: VehicleHistoryEvent[];
  title: string;
  showAllLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? events : events.slice(0, PREVIEW_COUNT);

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{title}</p>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <>
          <ul className="space-y-3">
            {shown.map((e, i) => (
              <li key={i} className="flex gap-3">
                <AppIcon name={e.icon} className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate font-medium">{e.title}</p>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{e.date}</span>
                  </div>
                  {(e.detail || e.author) && (
                    <p className="truncate text-xs text-muted-foreground">
                      {e.detail}
                      {e.detail && e.author ? " · " : ""}
                      {e.author && (
                        <>
                          <AppIcon name="user" className="inline size-3 -translate-y-px" /> {e.author}
                        </>
                      )}
                    </p>
                  )}
                </div>
              </li>
            ))}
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
