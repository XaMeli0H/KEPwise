"use client";

// Текст, который подгоняет размер шрифта под ширину контейнера: от max вниз,
// пока помещается в одну строку; на min — переносится в две. Нужен для названия
// компании в шапке: место есть — крупнее, места нет — мельче, но целиком
// (решение владельца 13.09: «не скрываем, а уменьшаем»).
import { useLayoutEffect, useRef } from "react";

export function FitText({ text, max = 17, min = 11, className = "" }: { text: string; max?: number; min?: number; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.whiteSpace = "nowrap";
      let size = max;
      el.style.fontSize = `${size}px`;
      while (size > min && el.scrollWidth - el.clientWidth > 1) {
        size -= 1;
        el.style.fontSize = `${size}px`;
      }
      // На минимуме всё ещё не влезает — две строки вместо обрезания.
      if (el.scrollWidth - el.clientWidth > 1) el.style.whiteSpace = "normal";
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.parentElement ?? el);
    return () => ro.disconnect();
  }, [text, max, min]);

  return (
    <p ref={ref} className={`line-clamp-2 break-words ${className}`} style={{ fontSize: max }}>
      {text}
    </p>
  );
}
