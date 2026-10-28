// Меню «⋯» у закупки (279, решение владельца 28.10): «Изменить» и «Удалить» вместо кнопки
// «Это ошибка». Пункты — ссылки с параметром адреса (`?edit=<id>` / `?delete=<id>`): форму
// и подтверждение рисует страница, как у карточки топливной карты (card-actions-menu).
//
// Список и подложка уходят порталом в body и встают по прямоугольнику кнопки (29.10,
// образец — section-menu.tsx). Карточка закупки — стеклянная `.bg-card`, а у неё
// `content-visibility: auto` (globals.css) включает paint containment: меню `absolute`
// под кнопкой выпадало за нижний край карточки и открывалось полоской без пунктов — и на
// телефоне, и на ПК; подложка `fixed inset-0` сжималась до карточки, и клик мимо меню
// его не закрывал. Сторож — purchase-menu.guard.test.ts.
"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

export function PurchaseMenu({ editHref, deleteHref }: { editHref: string; deleteHref: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const item = "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";

  // Положение — от прямоугольника кнопки: правый край и низ те же, что у прежнего
  // `absolute right-0 mt-1`. При прокрутке и смене размера окна пересчитывается —
  // меню едет за кнопкой (закрывать по прокрутке нельзя: хвост плавной прокрутки
  // после тапа закрывал бы его сразу).
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom, right: document.documentElement.clientWidth - r.right });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  // Портал увёл список в конец body, и Tab с кнопки его перепрыгивал бы: при открытии
  // фокус встаёт на первый пункт, Escape закрывает и возвращает фокус на кнопку.
  const placed = pos !== null;
  useEffect(() => {
    if (open && placed) menu.current?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
  }, [open, placed]);

  return (
    <div className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("more")}
        className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
      >
        <AppIcon name="more" className="size-5" />
      </button>
      {open &&
        pos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
            <div
              ref={menu}
              role="menu"
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.preventDefault();
                setOpen(false);
                trigger.current?.focus();
              }}
              style={{ top: pos.top, right: pos.right }}
              className="fixed z-50 mt-1 w-48 rounded-xl border border-border bg-card p-1 shadow-lg"
            >
              <Link prefetch={false} scroll={false} href={editHref} className={item} onClick={() => setOpen(false)}>
                <AppIcon name="pencil" className="size-4.5 shrink-0" /> {t("edit")}
              </Link>
              <Link prefetch={false} scroll={false} href={deleteHref} className={`${item} text-danger`} onClick={() => setOpen(false)}>
                <AppIcon name="trash" className="size-4.5 shrink-0" /> {t("delete")}
              </Link>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
