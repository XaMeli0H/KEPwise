"use client";

import { useEffect, useState } from "react";

/** Высота софт-клавиатуры (px) из visualViewport: layout-высота минус видимая
 *  минус смещение. 0 — где клавиатуры нет или API отсутствует (SSR/десктоп). */
export function keyboardInset(
  innerHeight: number,
  vvHeight: number,
  vvOffsetTop: number,
): number {
  return Math.max(0, Math.round(innerHeight - vvHeight - vvOffsetTop));
}

/**
 * Подписка на iOS/Android софт-клавиатуру. Fixed-элементы у нижнего края iOS
 * НЕ поднимает сам — Safari вместо этого скроллит страницу «рывком»; поднимаем
 * панель на величину инсета сами, и рывок исчезает.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () =>
      setInset(keyboardInset(window.innerHeight, vv.height, vv.offsetTop));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  return inset;
}
