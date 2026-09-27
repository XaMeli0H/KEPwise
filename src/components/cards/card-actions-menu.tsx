"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

/**
 * Меню «⋯» в шапке топливной карты (решение владельца 27.09): изменить, PIN,
 * статус. Показывается только с правом записи в «Топливо» — решает страница
 * через cardMenuMode. «Перенести в другое депо» (198, решение 28.09) — только
 * если у компании есть другая локация, где у человека тоже есть право записи.
 */
export function CardActionsMenu({ cardId, canMove = false }: { cardId: string; canMove?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const base = `/cards/registry/${cardId}`;
  const item = "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("more")}
        className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
      >
        <AppIcon name="more" className="size-5" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="menu"
            className="absolute right-0 z-50 mt-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg"
          >
            <Link prefetch={false} scroll={false} href={`${base}?edit=1`} className={item} onClick={() => setOpen(false)}>
              <AppIcon name="pencil" className="size-4.5 shrink-0" /> {t("edit")}
            </Link>
            <Link prefetch={false} scroll={false} href={`${base}?pin=1`} className={item} onClick={() => setOpen(false)}>
              <AppIcon name="key" className="size-4.5 shrink-0" /> {t("fcPin")}
            </Link>
            <Link prefetch={false} scroll={false} href={`${base}?status=1`} className={item} onClick={() => setOpen(false)}>
              <AppIcon name="target" className="size-4.5 shrink-0" /> {t("changeStatus")}
            </Link>
            {canMove && (
              <Link prefetch={false} scroll={false} href={`${base}?move=1`} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="map" className="size-4.5 shrink-0" /> {t("fcMoveToDepot")}
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}
