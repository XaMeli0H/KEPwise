"use client";

// Меню передачи карт над реестром: выдать, забрать, заменить — как
// «Fahrzeugübergabe» у машин (fleet/handover-menu.tsx), только карты. Три
// действия под одной кнопкой: на телефоне ряд из трёх не помещается.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";

export function CardHandoverMenu({ className = "" }: { className?: string }) {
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
    <div ref={box} className={`relative ${className}`}>
      <Button
        variant="secondary"
        className="w-full px-3"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <AppIcon name="key" className="inline size-4 -translate-y-px" /> {t("fcHandoverMenu")}
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 right-0 top-full z-20 mt-1 rounded-2xl border border-border bg-card p-1.5 shadow-lg"
        >
          <Link role="menuitem" className={item} href="/cards/handover?mode=issue">
            {t("fcIssueCard")}
          </Link>
          <Link role="menuitem" className={item} href="/cards/handover?mode=return">
            {t("fcReturnCard")}
          </Link>
          <Link role="menuitem" className={item} href="/cards/handover?mode=replace">
            {t("fcReplaceCard")}
          </Link>
        </div>
      )}
    </div>
  );
}
