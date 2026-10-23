"use client";

import Link from "next/link";
import { useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import type { EmployeeHistoryEvent } from "@/lib/personnel/employee-history";

/**
 * Сколько строк видно сразу. Пять — как в карточке машины: карточка отвечает на
 * вопрос «что с человеком сейчас», а не заменяет журнал; полная история живёт в
 * отчёте по сотруднику.
 */
const PREVIEW_COUNT = 5;

/**
 * Секция «История» в карточке сотрудника: отпуска и больничные, штрафы,
 * передачи машин, подписанные инструктажи, документы и вехи трудовых отношений
 * — одной лентой, свежее сверху. События приходят с сервера уже
 * локализованными (см. `employeeHistory`).
 */
export function EmployeeHistorySection({
  events,
  title,
  showAllLabel,
  emptyLabel,
}: {
  events: EmployeeHistoryEvent[];
  title: string;
  showAllLabel: string;
  /** Что показать вместо списка при нуле событий — «Записей пока нет», не прочерк. */
  emptyLabel: string;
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
            {shown.map((e, i) => (
              // Ошибочная запись приглушена целиком: и подпись, и сумма — иначе
              // снятый штраф читается в ленте как настоящий.
              <li key={i} className={`flex gap-3 ${e.voided ? "opacity-60" : ""}`}>
                <AppIcon
                  name={e.icon}
                  className={`mt-0.5 size-5 shrink-0 ${e.tone === "success" ? "text-success" : e.tone === "danger" ? "text-danger" : "text-muted-foreground"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={`truncate font-medium ${e.voided ? "line-through" : ""}`}>{e.title}</p>
                    <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
                      {e.link && (
                        <Link
                          href={e.link.url}
                          // Акт передачи — route handler, а не страница: без этого
                          // Link префетчит его как RSC и получает 404.
                          prefetch={false}
                          target={e.link.newTab ? "_blank" : undefined}
                          rel={e.link.newTab ? "noopener" : undefined}
                          aria-label={e.link.ariaLabel}
                          className="inline-flex items-center gap-1 rounded-lg border border-border px-1.5 py-0.5 text-[11px] normal-case"
                        >
                          <AppIcon name="file" className="size-3" />
                        </Link>
                      )}
                      {e.date}
                    </span>
                  </div>
                  {e.detail && <p className="truncate text-xs text-muted-foreground">{e.detail}</p>}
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
