"use client";

// «Требует внимания»: до четырёх групп сразу, остальные — «Ещё N» на месте.
// Нет права на источник — группы в списке просто нет (это решает сборка групп).
import Link from "next/link";
import { useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import type { AttentionGroup } from "@/lib/dashboard/attention";

const VISIBLE = 4;
const INLINE_ITEMS = 3; // имён в строке группы; остальное — «+N»

export function AttentionCard({
  title,
  groups,
  okText,
  moreLabel,
}: {
  title: string;
  groups: AttentionGroup[];
  okText: string;
  moreLabel: (n: number) => string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? groups : groups.slice(0, VISIBLE);
  const hidden = groups.length - shown.length;

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">
        <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {title}
      </p>
      {groups.length === 0 ? (
        <p className="text-sm text-success">{okText}</p>
      ) : (
        <>
          <ul className="space-y-2">
            {shown.map((g) => (
              <li key={g.id} data-testid="attn-group" className="text-sm">
                <p className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${g.severity === "red" ? "bg-danger" : "bg-warning"}`}
                  />
                  {g.href ? (
                    <Link prefetch={false} href={g.href} className="font-medium hover:underline">
                      {g.label}
                    </Link>
                  ) : (
                    <span className="font-medium">{g.label}</span>
                  )}
                  <span className="text-muted-foreground tabular-nums">({g.count})</span>
                </p>
                {g.summary ? (
                  <p className="pl-4 text-xs text-muted-foreground">{g.summary}</p>
                ) : (
                  g.items.length > 0 && (
                    <p className="pl-4 text-xs text-muted-foreground">
                      {g.items.slice(0, INLINE_ITEMS).map((it, i) => (
                        <span key={it.href + i}>
                          {i > 0 && ", "}
                          <Link prefetch={false} href={it.href} className="hover:underline">
                            {it.label}
                          </Link>
                          {it.note && ` — ${it.note}`}
                        </span>
                      ))}
                      {g.items.length > INLINE_ITEMS && ` +${g.items.length - INLINE_ITEMS}`}
                    </p>
                  )
                )}
              </li>
            ))}
          </ul>
          {hidden > 0 && (
            <button type="button" onClick={() => setAll(true)} className="text-xs font-medium text-accent hover:underline">
              {moreLabel(hidden)}
            </button>
          )}
        </>
      )}
    </section>
  );
}
