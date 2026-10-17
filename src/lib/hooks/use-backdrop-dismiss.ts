"use client";

// Закрытие шторки или окна тапом по затемнённому фону — только если нажатие и
// НАЧАЛОСЬ, и ЗАКОНЧИЛОСЬ на самом фоне. `click` браузер шлёт общему предку точек
// нажатия и отпускания: выделил число в поле шторки, потянул палец за её край —
// клик прилетал фону, и шторка закрывалась вместе с набранным (владелец 16.10:
// «выделяем количество и тянем за рамку — вылетает»). `stopPropagation` на самой
// шторке от этого не спасал: событие рождается уже на фоне.
//
// Использование: `<div className="fixed inset-0 …" {...useBackdropDismiss(onClose)}>`.
// `undefined` — фон не закрывает (например, пока идёт отправка).

import { useRef, type MouseEvent, type PointerEvent } from "react";

export function useBackdropDismiss(onClose: (() => void) | undefined | null | false) {
  const startedOnBackdrop = useRef(false);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      startedOnBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      const fromBackdrop = startedOnBackdrop.current && e.target === e.currentTarget;
      startedOnBackdrop.current = false;
      if (fromBackdrop && onClose) onClose();
    },
  };
}
