"use client";

import { useLayoutEffect } from "react";
import { PAD_ATTR, isPadDevice, padLayoutAt } from "@/lib/layout/desktop";

/**
 * Метка планшета `data-pad` на <html>, пока открыта оболочка приложения.
 *
 * Первый кадр ставит PAD_SCRIPT (строкой в layout, до отрисовки). Этот компонент делает то,
 * чего скрипт не может:
 *  • после входа: переход /login → приложение идёт без перезагрузки, а скрипт из разметки
 *    React на клиенте не выполняет — вертикальный iPad оставался бы растянутым телефоном;
 *  • при смене ширины окна: Split View, Slide Over и окна iPadOS 26 бывают узкими, как
 *    телефон, — там раскладка телефона, а вернули ширину — снова ПК;
 *  • при выходе из оболочки метку снимает: вход и лендинг верстаются по-своему.
 */
export function PadFlag() {
  useLayoutEffect(() => {
    if (!isPadDevice(navigator.userAgent, navigator.maxTouchPoints || 0)) return;
    const root = document.documentElement;
    const apply = () => {
      root.toggleAttribute(PAD_ATTR, padLayoutAt(window.innerWidth || window.screen?.width || 0));
    };
    apply();
    window.addEventListener("resize", apply);
    return () => {
      window.removeEventListener("resize", apply);
      root.removeAttribute(PAD_ATTR);
    };
  }, []);
  return null;
}
