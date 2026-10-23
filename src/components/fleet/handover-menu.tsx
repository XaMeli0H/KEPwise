"use client";

// Компактное меню из кнопки: выдать, забрать, заменить. Не модальное окно —
// раскрывается прямо под кнопкой и закрывается тапом вне или по Esc.
//
// Три действия под одной кнопкой, а не три кнопки в ряд: на телефоне ряд из
// трёх не помещается, а два из трёх нужны реже замены.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";

export function HandoverMenu() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-muted";

  return (
    <div ref={box} className="relative h-full">
      <Button
        variant="secondary"
        className="h-full w-full px-3"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <AppIcon name="key" className="inline size-4 -translate-y-px" />{" "}
        {t("handoverMenuTitle")}
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 right-0 top-full z-20 mt-1 rounded-2xl border border-border bg-card p-1.5 shadow-lg"
        >
          {/* Выдача — зелёная стрелка вправо, забор — красная влево, замена — две стрелки:
              человек различает действие по значку, не читая (23.10). */}
          <Link role="menuitem" className={item} href="/fleet/handover?mode=issue">
            <AppIcon name="arrowRight" className="size-4 shrink-0 text-success" />
            {t("handoverIssue")}
          </Link>
          <Link role="menuitem" className={item} href="/fleet/handover?mode=return">
            <AppIcon name="arrowLeft" className="size-4 shrink-0 text-danger" />
            {t("handoverReturn")}
          </Link>
          <Link role="menuitem" className={item} href="/fleet/replace">
            <AppIcon name="swap" className="size-4 shrink-0 text-muted-foreground" />
            {t("replaceVehicleTitle")}
          </Link>
        </div>
      )}
    </div>
  );
}
