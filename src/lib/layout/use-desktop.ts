"use client";

// ПК-раскладка на клиенте: то же правило, что у варианта `lg:` в globals.css —
// окно от 1024 px ИЛИ планшет (`data-pad` на <html>, ставит PAD_SCRIPT до
// отрисовки). На сервере — false: первый кадр считает телефон, и после
// гидратации на ПК экран перестраивается один раз (как `lg:` в CSS, который
// при этом уже стоит правильно — разметка одна, меняются только обработчики).
import { useSyncExternalStore } from "react";
import { DESKTOP_QUERY, PAD_ATTR } from "./desktop";

/** jsdom в тестах `matchMedia` не знает — там всегда телефон. */
function media(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_QUERY) : null;
}

function subscribe(onChange: () => void): () => void {
  const mq = media();
  if (!mq) return () => {};
  mq.addEventListener("change", onChange);
  // Метка планшета тоже меняется на ходу (PadFlag): окно iPad сжали до телефона или
  // вернули ширину. CSS это видит сам, а обработчикам (панель карты или шторка, плавающий
  // чат) надо сказать — иначе разметка телефона жила бы с логикой ПК.
  const watcher = typeof MutationObserver === "function" ? new MutationObserver(onChange) : null;
  watcher?.observe(document.documentElement, { attributes: true, attributeFilter: [PAD_ATTR] });
  return () => {
    mq.removeEventListener("change", onChange);
    watcher?.disconnect();
  };
}

function snapshot(): boolean {
  return Boolean(media()?.matches) || document.documentElement.hasAttribute(PAD_ATTR);
}

/** true — ПК или планшет: карта во всю область, список — панелью слева, не шторкой. */
export function useDesktopLayout(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
