// Меню «⋯» у закупки (279, решение владельца 28.10): «Изменить» и «Удалить» вместо кнопки
// «Это ошибка». Пункты — ссылки с параметром адреса (`?edit=<id>` / `?delete=<id>`): форму
// и подтверждение рисует страница, как у карточки топливной карты (card-actions-menu).
"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

export function PurchaseMenu({ editHref, deleteHref }: { editHref: string; deleteHref: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const item = "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";

  return (
    <div className="relative shrink-0">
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
          <div role="menu" className="absolute right-0 z-50 mt-1 w-48 rounded-xl border border-border bg-card p-1 shadow-lg">
            <Link prefetch={false} scroll={false} href={editHref} className={item} onClick={() => setOpen(false)}>
              <AppIcon name="pencil" className="size-4.5 shrink-0" /> {t("edit")}
            </Link>
            <Link prefetch={false} scroll={false} href={deleteHref} className={`${item} text-danger`} onClick={() => setOpen(false)}>
              <AppIcon name="trash" className="size-4.5 shrink-0" /> {t("delete")}
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
