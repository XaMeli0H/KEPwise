"use client";

// Явный рендер Turnstile. Implicit-режим (div.cf-turnstile) работает только при
// первой загрузке api.js: скрипт сканирует DOM один раз, и после мягкой навигации
// (редирект server action с ошибкой логина) новый контейнер оставался пустым —
// капча «исчезала», а кнопка вечно ждала токен. Здесь рендерим виджет сами при
// каждом маунте; скрытое поле cf-turnstile-response Turnstile добавляет сам.

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string | undefined;
      remove: (widgetId: string) => void;
    };
  }
}

export function TurnstileWidget({ siteKey }: { siteKey: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let widgetId: string | undefined;
    // api.js может ещё грузиться (afterInteractive) — поллим до готовности.
    const tryRender = () => {
      if (!window.turnstile || el.childElementCount > 0) return false;
      widgetId = window.turnstile.render(el, { sitekey: siteKey, theme: "auto" });
      return true;
    };
    if (!tryRender()) {
      const timer = setInterval(() => {
        if (tryRender()) clearInterval(timer);
      }, 100);
      return () => {
        clearInterval(timer);
        if (widgetId) window.turnstile?.remove(widgetId);
      };
    }
    return () => {
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, [siteKey]);

  return <div ref={ref} />;
}
