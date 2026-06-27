"use client";

import Link from "next/link";
import { useState } from "react";

export type SectionMenuItem = { label: string; href: string; icon?: string };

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
        className="rounded-lg px-2 py-1 text-xl leading-none text-muted-foreground hover:bg-muted"
      >
        ⋯
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div role="menu" className="absolute right-0 z-50 mt-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg">
            {items.map((it) => (
              <Link key={it.href + it.label} href={it.href} className={item} onClick={() => setOpen(false)}>
                {it.icon ? <span>{it.icon}</span> : null}
                {it.label}
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
