"use client";

// Оглавление карточки на ПК (спек 03.10, этап 2): ряд якорей по блокам под
// шапкой, липкий у верха прокручиваемой панели. До lg скрыто — телефон листает
// стопку как раньше. Подписи приходят готовыми строками с сервера (i18n в
// браузер не уезжает), пункты — только по блокам, которые страница реально
// отрисовала (блок без права — без пункта).
//
// На узкой панели (одна колонка, уже 40rem) — одна строка с горизонтальной
// прокруткой без полосы, текущий пункт подъезжает в вид сам; переносом в
// несколько строк ряд идёт только там, где помещаются две колонки: десять
// чипов на панели 524 px занимали бы четыре строки липкой шапки. Прокручивается
// внутренний ряд, а не сам липкий <nav>: липкому элементу со своей прокруткой
// Chrome сдвигал scrollLeft вслед за вертикальной прокруткой панели (замер
// 03.10: 133/879 → 979/3290), и ряд уезжал от текущего чипа.
//
// Текущий пункт — по IntersectionObserver с корнем в ближайшем прокручиваемом
// предке: с xl это правая панель SplitView, на lg — `main`. Правило простое:
// текущий — первый по порядку блок, пересекающий «линию чтения» сразу под
// оглавлением; если текущий её ещё пересекает — остаётся (в две колонки линию
// пересекают два блока сразу, и выбранный щелчком не должен тут же уступать
// соседу слева). У конца прокрутки — последний видимый блок: до линии ему уже
// не доехать. Щелчок закрепляет пункт до первой ручной прокрутки (колесо,
// палец, клавиша, захват полосы прокрутки).
//
// Прокрутка к блоку плавная; по её окончании (`scrollend`) — одна точная
// поправка: в стекле карточки ниже экрана стоят заглушками
// (`content-visibility: auto`, globals.css) и раскрываются по ходу анимации,
// сдвигая цель на сотню пикселей под оглавление.

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { hashTargetId } from "@/components/ui/scroll-to-hash";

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
/** С этой ширины окна оглавление видно (lg) — ниже наблюдателей не ставим. */
const SHOWN_QUERY = "(min-width: 64rem)";

export function CardToc({ items, label }: { items: CardTocItem[]; label?: string }) {
  const navRef = useRef<HTMLElement>(null);
  const activeRef = useRef<string | null>(null);
  const pinnedRef = useRef<string | null>(null);
  const pendingRef = useRef<HTMLElement | null>(null);
  // Для какой карточки якорь из адреса уже отработан: при смене окна (lg)
  // эффект идёт заново, а прокручивать к якорю второй раз нельзя.
  const hashDoneRef = useRef<string | null>(null);
  // Переход на другую карточку в SplitView оставляет тот же экземпляр —
  // закрепление и текущий пункт прежней карточки сбрасываем.
  const pathname = usePathname();
  // Окно пересекло lg: оглавление появилось или скрылось — наблюдатели заново.
  const [shownTick, setShownTick] = useState(0);
  const ids = items.map((i) => i.id).join("|");
  // Текущий пункт привязан к карточке: ключ сменился — подсветки нет, пока
  // наблюдатель не выберет заново (без setState внутри эффекта).
  const key = `${pathname ?? ""}|${ids}`;
  const [chosen, setChosen] = useState<{ key: string; id: string | null }>({ key, id: null });
  const active = chosen.key === key ? chosen.id : null;

  const choose = useCallback(
    (id: string | null) => {
      if (activeRef.current === id) return;
      activeRef.current = id;
      setChosen({ key, id });
    },
    [key],
  );

  /** Точная доводка после плавной прокрутки — один раз на щелчок. */
  const settle = useCallback((el: HTMLElement) => {
    if (pendingRef.current !== el) return;
    pendingRef.current = null;
    el.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const mql = matchMedia(SHOWN_QUERY);
    const onChange = () => setShownTick((t) => t + 1);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  // Текущий чип — в вид внутри ряда: только по горизонтали и без анимации.
  // Саму панель не трогаем, а плавную прокрутку ряда Chrome обрывал, когда
  // следом стартовала доводка панели (scrollIntoView) — ряд замирал на полпути.
  useEffect(() => {
    const chip = navRef.current?.querySelector<HTMLElement>('[aria-current="location"]');
    const row = chip?.parentElement;
    if (!chip || !row || row.scrollWidth <= row.clientWidth) return;
    const left = chip.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    const right = left + chip.getBoundingClientRect().width;
    if (left < row.scrollLeft) row.scrollLeft = Math.max(0, left - 8);
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth + 8;
  }, [active]);

  useEffect(() => {
    pinnedRef.current = null;
    pendingRef.current = null;
    activeRef.current = null;
    const nav = navRef.current;
    if (!nav || items.length === 0) return;
    // До lg оглавление скрыто (hidden lg:flex): ни наблюдателей, ни слушателей.
    if (getComputedStyle(nav).display === "none") return;
    // Высота оглавления — в переменную корня карточки: от неё отступают якоря
    // (`CardBlock`). Ряд может переноситься на две строки на широкой панели.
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
      if (first && first.getBoundingClientRect().top >= line) choose(first.id);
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

    // Ссылка на раздел (`/employees/<id>#emp-docs`): родной переход браузера к
    // якорю не переживает потоковую отрисовку панели — прокручиваем сами, один
    // раз на карточку, уже с учётом высоты оглавления (scroll-margin якоря).
    if (hashDoneRef.current !== key) {
      hashDoneRef.current = key;
      const hashId = typeof window !== "undefined" ? hashTargetId(window.location.hash) : "";
      const target = hashId && items.some((i) => i.id === hashId) ? document.getElementById(hashId) : null;
      if (target) {
        pinnedRef.current = hashId;
        choose(hashId);
        target.scrollIntoView({ block: "start" });
      }
    }

    // Ручная прокрутка снимает закрепление щелчком и отменяет доводку; плавная
    // прокрутка программой этих событий не даёт. pointerdown — захват полосы
    // прокрутки мышью.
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
    target.addEventListener("pointerdown", unpin, { passive: true });
    target.addEventListener("keydown", unpin);
    target.addEventListener("scrollend", onScrollEnd);
    return () => {
      ro?.disconnect();
      io?.disconnect();
      target.removeEventListener("wheel", unpin);
      target.removeEventListener("touchmove", unpin);
      target.removeEventListener("pointerdown", unpin);
      target.removeEventListener("keydown", unpin);
      target.removeEventListener("scrollend", onScrollEnd);
      host?.style.removeProperty("--card-toc-h");
    };
    // Пункты меняются только вместе с блоками страницы, карточка — с адресом (key).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shownTick, choose, settle]);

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
    <nav ref={navRef} aria-label={label} className="card-toc sticky z-10 mb-4 hidden py-2 lg:-top-6 lg:flex xl:-top-4">
      <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap gap-1.5 overflow-x-auto @min-[40rem]:flex-wrap @min-[40rem]:overflow-visible">
      {items.map((item) => {
        const current = item.id === active;
        return (
          <a
            key={item.id}
            href={`#${item.id}`}
            aria-current={current ? "location" : undefined}
            onClick={(e) => onClick(e, item.id)}
            // Не bg-card: в стекле .bg-card получает content-visibility: auto
            // (globals.css), и чипы, уехавшие за край ряда, превращались в
            // заглушки 110 px — ряд укорачивался, и до последнего чипа было
            // не докрутить.
            className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              current
                ? "border-foreground/25 bg-muted text-foreground"
                : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.label}
          </a>
        );
      })}
      </div>
    </nav>
  );
}
