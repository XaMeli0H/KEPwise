"use client";

// Сворачиваемая категория внутри карточки компании (/platform). Свёрнута по
// умолчанию, в шапке — иконка, название и краткая сводка; раскрывается по клику.
// Один визуальный шаблон для всех категорий (подписка, лимиты, компания, ключ…).

import type { ReactNode } from "react";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

export function Category({
  icon,
  label,
  summary,
  children,
  danger = false,
  defaultOpen = false,
}: {
  icon: AppIconName;
  label: string;
  /** Краткая сводка справа в шапке (что внутри, не раскрывая). */
  summary?: ReactNode;
  children: ReactNode;
  danger?: boolean;
  defaultOpen?: boolean;
}) {
  return (
    <details
      className={`group/cat rounded-xl border bg-muted/40 open:bg-muted/60 ${
        danger ? "border-danger/25" : "border-border"
      }`}
      {...(defaultOpen ? { open: true } : {})}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <AppIcon name={icon} className={`size-4 shrink-0 ${danger ? "text-danger" : "text-muted-foreground"}`} />
        <span className={danger ? "text-danger" : ""}>{label}</span>
        {summary != null && (
          <span className="ml-auto max-w-[54%] truncate text-right text-xs font-normal text-muted-foreground">
            {summary}
          </span>
        )}
        <span
          className={`shrink-0 text-[10px] text-muted-foreground transition group-open/cat:rotate-180 ${
            summary != null ? "ml-1.5" : "ml-auto"
          }`}
        >
          ▾
        </span>
      </summary>
      <div className="border-t border-border px-3 pb-3 pt-2.5">{children}</div>
    </details>
  );
}
