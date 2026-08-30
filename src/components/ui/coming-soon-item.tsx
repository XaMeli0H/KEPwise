"use client";

// Кнопка-заглушка будущего раздела (структура по схеме Миши): выглядит как
// обычный пункт хаба, но вместо перехода раскрывает пояснение «в разработке».
// Тексты приходят готовыми с сервера — компонент сам ничего не переводит.
import { useState } from "react";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

export function ComingSoonItem({
  icon,
  title,
  desc,
  badge,
  note,
}: {
  icon: AppIconName;
  title: string;
  desc: string;
  badge: string;
  note: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
      className="w-full rounded-2xl bg-card p-4 text-left shadow-sm transition-transform duration-100 active:scale-[0.99]"
    >
      <span className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <AppIcon name={icon} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">{title}</span>
            <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
              {badge}
            </span>
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{desc}</span>
        </span>
      </span>
      {open && (
        <span className="mt-2 block rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          {note}
        </span>
      )}
    </button>
  );
}
