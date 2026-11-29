"use client";

import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { downloadFile } from "@/lib/download/client";
import { ListLocContext } from "@/components/locations/list-loc-context";
import { listPdfHref } from "@/lib/export/list-href";

export type SectionMenuItem = {
  label: string;
  href: string;
  icon?: AppIconName;
  /**
   * Колонка ПК во «Все локации»: к адресу добавляется `?loc=` выбранного в списке
   * чипа локации (ListLocContext) — PDF-список выгружает то же, что видно (U5).
   */
  listLoc?: boolean;
  /** Открыть во вкладке (PDF для чтения, 02.11), а не скачать файлом. */
  newTab?: boolean;
  /**
   * Видимое имя файла для шапки просмотрщика на телефоне (data-file-name): пока файл
   * грузится и при ошибке шапка иначе показывает последний сегмент адреса («export»).
   * Итоговое имя всё равно берётся из Content-Disposition.
   */
  fileName?: string;
};

/** Меню «⋯» в шапке раздела: добавление, экспорт и прочие действия. */
export function SectionMenu({ items, label = "⋯" }: { items: SectionMenuItem[]; label?: string }) {
  // Открытое меню — это ещё и место под кнопкой: подложка и список уезжают
  // порталом в body (04.10). В шапке колонки на ПК (тогда липкой, с
  // backdrop-filter = containing block и z-10 = своим stacking context) подложка
  // `fixed inset-0` сжималась до шапки, и клик по строке списка меню не закрывал;
  // портал оставлен: меню не зависит от того, в каком контейнере стоит кнопка.
  // Положение — от прямоугольника кнопки: правый край и низ те же, что у
  // прежнего `absolute right-0 mt-1`, поэтому на телефоне меню стоит там же; при
  // прокрутке и смене размера окна положение пересчитывается, и меню едет за
  // кнопкой, как ехало раньше вместе с разметкой (закрывать его по прокрутке
  // нельзя: хвост плавной прокрутки после тапа закрывал меню сразу).
  const listLoc = useContext(ListLocContext);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const item = "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";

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

  // Портал увёл список в конец body, и Tab с кнопки «⋯» его перепрыгивал: при
  // открытии фокус встаёт на первый пункт, Escape закрывает и возвращает фокус
  // на кнопку. Прокрутку фокус не трогает (preventScroll) — меню встаёт как раньше.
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
        aria-label={label}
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
              className="fixed z-50 mt-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg"
            >
              {/* Пункт-выгрузка ведёт на /api/… — и такой адрес нельзя отдавать <Link>.
                  Предзагрузка ВЫПОЛНЯЕТ роут (16.09: открытие меню дало две записи «отчёт
                  выгружен» до клика), а `prefetch={false}` лечит только половину: клик по
                  <Link> запускает роут ДВАЖДЫ. Клиентский роутер сначала делает RSC-запрос —
                  роут отрабатывает целиком, файл собирается, в журнал падает запись, — потом
                  видит не-RSC content-type и уходит в `doMpaNavigation`, браузер идёт по
                  адресу, и роут выполняется второй раз (next/dist/client/components/
                  router-reducer/fetch-server-response.js). Журнал выгрузок append-only и
                  служит доказательством (HGB), поэтому двойная запись — не косметика.
                  Обычная <a> — ровно один запуск. С 02.10 файл забирает downloadFile (один
                  fetch — один запуск; на iPhone с экрана «Домой» переход по ссылке-вложению
                  запирал человека в просмотрщике без «назад»). href остаётся для
                  «открыть в новой вкладке» и без JS. */}
              {items.map((raw) => {
                const it = raw.listLoc ? { ...raw, href: listPdfHref(raw.href, listLoc) } : raw;
                const body = (
                  <>
                    {it.icon ? <AppIcon name={it.icon} className="size-4.5 shrink-0" /> : null}
                    {it.label}
                  </>
                );
                const key = raw.href + it.label;
                return it.newTab ? (
                  <a
                    key={key}
                    href={it.href}
                    target="_blank"
                    rel="noopener"
                    data-file-name={it.fileName}
                    className={item}
                    onClick={() => setOpen(false)}
                  >
                    {body}
                  </a>
                ) : it.href.startsWith("/api/") ? (
                  <a
                    key={key}
                    href={it.href}
                    className={item}
                    onClick={(e) => {
                      e.preventDefault();
                      setOpen(false);
                      void downloadFile(it.href);
                    }}
                  >
                    {body}
                  </a>
                ) : (
                  <Link key={key} href={it.href} className={item} onClick={() => setOpen(false)}>
                    {body}
                  </Link>
                );
              })}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
