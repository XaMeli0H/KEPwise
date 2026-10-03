"use client";

// Оглавление карточки на ПК (спек 03.10, этап 2): ряд якорей по блокам под
// шапкой, липкий у верха прокручиваемой панели. До lg скрыто — телефон листает
// стопку как раньше. Подписи приходят готовыми строками с сервера (i18n в
// браузер не уезжает), пункты — только по блокам, которые страница реально
// отрисовала (блок без права — без пункта).
//
// Текущий пункт — по IntersectionObserver с корнем в ближайшем прокручиваемом
// предке: с xl это правая панель SplitView, на lg — `main`. Правило простое:
// текущий — первый по порядку блок, пересекающий «линию чтения» сразу под
// оглавлением; если текущий её ещё пересекает — остаётся (в две колонки линию
// пересекают два блока сразу, и выбранный щелчком не должен тут же уступать
// соседу слева). У конца прокрутки — последний видимый блок: до линии ему уже
// не доехать. Щелчок закрепляет пункт до первой ручной прокрутки.
//
// Прокрутка к блоку плавная; по её окончании (`scrollend`) — одна точная
// поправка: в стекле карточки ниже экрана стоят заглушками
// (`content-visibility: auto`, globals.css) и раскрываются по ходу анимации,
// сдвигая цель на сотню пикселей под оглавление.

import { useCallback, useEffect, useRef, useState } from "react";

export type CardTocItem = { id: string; label: string };

/** Ближайший предок с собственной вертикальной прокруткой (панель или main). */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll") return p;
  }
  return null;
}

/** Без плавности задержка не нужна; иначе — потолок на случай, что `scrollend` браузер не знает. */
const SETTLE_FALLBACK_MS = 1200;

export function CardToc({ items, label }: { items: CardTocItem[]; label?: string }) {
  const navRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const pinnedRef = useRef<string | null>(null);
  const pendingRef = useRef<HTMLElement | null>(null);
  const ids = items.map((i) => i.id).join("|");

  const choose = useCallback((id: string | null) => {
    if (activeRef.current === id) return;
    activeRef.current = id;
    setActive(id);
  }, []);

  /** Точная доводка после плавной прокрутки — один раз на щелчок. */
  const settle = useCallback((el: HTMLElement) => {
    if (pendingRef.current !== el) return;
    pendingRef.current = null;
    el.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || items.length === 0) return;
    // Высота оглавления — в переменную корня карточки: от неё отступают якоря
    // (`CardBlock`). Ряд может переноситься на две строки на узкой панели.
    const host = nav.parentElement;
    const publishHeight = () => host?.style.setProperty("--card-toc-h", `${nav.offsetHeight}px`);
    publishHeight();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publishHeight);
    ro?.observe(nav);

    const root = scrollParentOf(nav);
    const blocks = items
      .map((i) => document.getElementById(i.id))
      .filter((b): b is HTMLElement => b !== null);

    const evaluate = () => {
      if (pinnedRef.current) return;
      const top = root ? root.getBoundingClientRect().top : 0;
      const bottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
      const line = top + nav.offsetHeight + 8;
      const scrollTop = root ? root.scrollTop : window.scrollY;
      const scrollMax = root
        ? root.scrollHeight - root.clientHeight
        : document.documentElement.scrollHeight - window.innerHeight;
      if (scrollTop > 0 && scrollTop >= scrollMax - 2) {
        const visible = blocks.filter((b) => {
          const r = b.getBoundingClientRect();
          return r.bottom > line && r.top < bottom;
        });
        if (visible.length > 0) return choose(visible[visible.length - 1].id);
      }
      const crossing = blocks.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.top <= line && r.bottom > line;
      });
      const current = activeRef.current;
      if (current && crossing.some((b) => b.id === current)) return;
      if (crossing.length > 0) return choose(crossing[0].id);
      // Линия выше всех блоков (прокрутка у самого верха) — первый пункт.
      const first = blocks[0];
      if (first && first.getBoundingClientRect().top > line) choose(first.id);
    };

    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(evaluate, {
            root,
            threshold: Array.from({ length: 51 }, (_, i) => i / 50),
          });
    for (const b of blocks) io?.observe(b);
    evaluate();

    // Ручная прокрутка снимает закрепление щелчком и отменяет доводку; плавная
    // прокрутка программой этих событий не даёт.
    const unpin = () => {
      pendingRef.current = null;
      if (!pinnedRef.current) return;
      pinnedRef.current = null;
      evaluate();
    };
    const onScrollEnd = () => {
      if (pendingRef.current) settle(pendingRef.current);
    };
    const target: HTMLElement | Window = root ?? window;
    target.addEventListener("wheel", unpin, { passive: true });
    target.addEventListener("touchmove", unpin, { passive: true });
    target.addEventListener("keydown", unpin);
    target.addEventListener("scrollend", onScrollEnd);
    return () => {
      ro?.disconnect();
      io?.disconnect();
      target.removeEventListener("wheel", unpin);
      target.removeEventListener("touchmove", unpin);
      target.removeEventListener("keydown", unpin);
      target.removeEventListener("scrollend", onScrollEnd);
      host?.style.removeProperty("--card-toc-h");
    };
    // Пункты меняются только вместе с блоками страницы.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, choose, settle]);

  if (items.length === 0) return null;

  const onClick = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id);
    if (!el) return; // нет блока — обычный переход по якорю
    e.preventDefault();
    pinnedRef.current = id;
    choose(id);
    pendingRef.current = el;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => settle(el), SETTLE_FALLBACK_MS);
    // Адрес с якорем — чтобы ссылкой на раздел можно было поделиться; записи в
    // истории это не добавляет.
    window.history.replaceState(window.history.state, "", `#${id}`);
  };

  return (
    // Липкое у верхней кромки прокрутки: отрицательный top гасит внутренний
    // отступ панели (xl:pt-4) и main (lg:pt-6), иначе под ним проезжает полоса.
    <nav
      ref={navRef}
      aria-label={label}
      className="card-toc sticky z-10 mb-4 hidden flex-wrap gap-1.5 py-2 lg:-top-6 lg:flex xl:-top-4"
    >
      {items.map((item) => {
        const current = item.id === active;
        return (
          <a
            key={item.id}
            href={`#${item.id}`}
            aria-current={current ? "location" : undefined}
            onClick={(e) => onClick(e, item.id)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              current
                ? "border-foreground/25 bg-muted text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.label}
          </a>
        );
      })}
    </nav>
  );
}
