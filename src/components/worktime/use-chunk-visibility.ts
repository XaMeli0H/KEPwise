"use client";

// Виден ли кусок таблицы месяца (month-board.tsx) — рядом ли он с экраном.
// Наблюдатель смотрит относительно ближайшего прокручиваемого предка (в оболочке
// прокручивается <main>, а не окно), с запасом REACH_PX сверху и снизу — кусок
// строится заранее, до того как въедет в экран. Ушёл за запас — отдаём его высоту
// (заглушка займёт столько же, прокрутка не прыгает) и прячем.
//
// Скрытая таблица (`display:none` на телефоне) пересечений не даёт вовсе: куски
// остаются заглушками, телефон не строит невидимую ему сетку.
//
// Почему не «построил — и пусть живёт»: стоимость кадра у этой таблицы растёт с
// числом строк в DOM (липкие колонки × 31 клетка), поэтому ушедшие куски снимаем.
import { startTransition, useEffect, useRef, useState, type RefObject } from "react";

const REACH_PX = 1000;

/** Ближайший предок, который действительно прокручивается по вертикали; иначе окно (null). */
function scrollRoot(el: Element): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}

export function useChunkVisibility(
  ref: RefObject<HTMLElement | null>,
  initial: boolean,
  onMeasure: (height: number) => void,
): boolean {
  const [visible, setVisible] = useState(initial);
  const measure = useRef(onMeasure);
  useEffect(() => {
    measure.current = onMeasure;
  }, [onMeasure]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      // Без наблюдателя — по-старому, всё целиком.
      queueMicrotask(() => setVisible(true));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        if (e.isIntersecting) {
          // Построить — срочно: кусок въезжает в экран.
          setVisible(true);
          return;
        }
        const h = e.boundingClientRect.height;
        // Снять — не к спеху: переходом, React сделает это между кадрами прокрутки.
        startTransition(() => {
          if (h > 0) measure.current(h);
          setVisible(false);
        });
      },
      { root: scrollRoot(el), rootMargin: `${REACH_PX}px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);

  return visible;
}
