"use client";

import Link from "next/link";
import { useState } from "react";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

export type SectionMenuItem = { label: string; href: string; icon?: AppIconName };

/** Меню «⋯» в шапке раздела: добавление, экспорт и прочие действия. */
export function SectionMenu({ items, label = "⋯" }: { items: SectionMenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const item = "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
      >
        <AppIcon name="more" className="size-5" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div role="menu" className="absolute right-0 z-50 mt-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg">
            {/* Пункт-выгрузка ведёт на /api/…: предзагрузка такой ссылки ВЫПОЛНЯЕТ роут —
                файл собирается и в журнал выгрузок падает запись, хотя человек ничего не
                скачивал (16.09: открытие меню «⋯» дало две записи «отчёт выгружен» до
                клика). Хаб «Отчёты» по той же причине ставит prefetch={false}. */}
            {items.map((it) => (
              <Link
                key={it.href + it.label}
                href={it.href}
                prefetch={it.href.startsWith("/api/") ? false : undefined}
                className={item}
                onClick={() => setOpen(false)}
              >
                {it.icon ? <AppIcon name={it.icon} className="size-4.5 shrink-0" /> : null}
                {it.label}
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
