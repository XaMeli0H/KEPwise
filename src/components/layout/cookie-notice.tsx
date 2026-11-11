"use client";

// Информационный cookie-баннер: у приложения ТОЛЬКО технически необходимые
// cookies (сессия входа, язык, тема) — согласие по DSGVO/TTDSG на них не
// требуется, поэтому кнопка одна («Понятно»). Появится «отказаться», только
// если когда-нибудь добавим необязательные cookies (аналитика и т.п.).

import { useEffect, useState } from "react";
import { isNativeApp } from "@/lib/native/bridge";
import { isDesktopAppClient } from "@/lib/native/desktop";

const ACK_KEY = "kepwise-cookie-ack";

export function CookieNotice({
  text,
  linkLabel,
  detailsLabel,
  okLabel,
}: {
  text: string;
  linkLabel: string;
  detailsLabel: string;
  okLabel: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // rAF: показываем баннер асинхронно — без синхронного setState в эффекте
    // (каскадный ререндер) и без расхождения SSR/клиент при гидрации.
    const id = requestAnimationFrame(() => {
      try {
        // В приложении KEPwise (из App Store и для Windows) плашки нет: это примета сайта, а
        // не программы (владелец, 11.11). Сведения о cookies остаются в «Datenschutz» — он
        // открыт из настроек и из формы входа.
        if (isNativeApp() || isDesktopAppClient()) return;
        if (!localStorage.getItem(ACK_KEY)) setVisible(true);
      } catch {
        /* приватный режим без localStorage — баннер не показываем */
      }
    });
    return () => cancelAnimationFrame(id);
  }, []);

  if (!visible) return null;

  // Обёртка поднята над нижней навигацией (≈4rem + safe-area), иначе баннер
  // перекрывал таб-бар и перехватывал тапы. pointer-events-none на обёртке +
  // auto на карточке — прозрачные поля обёртки не блокируют навигацию под ними.
  return (
    <div className="cookie-notice pointer-events-none fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-50 p-3">
      <div className="pointer-events-auto mx-auto flex max-w-lg flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3 text-xs shadow-lg">
        <span className="min-w-0 flex-1">
          🍪 {text}{" "}
          <a href="/datenschutz#cookies" target="_blank" className="underline">
            {detailsLabel}
          </a>
          {" · "}
          <a href="/datenschutz" target="_blank" className="underline">
            {linkLabel}
          </a>
        </span>
        <button
          type="button"
          onClick={() => {
            try {
              localStorage.setItem(ACK_KEY, "1");
            } catch {}
            setVisible(false);
          }}
          className="min-h-9 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground"
        >
          {okLabel}
        </button>
      </div>
    </div>
  );
}
