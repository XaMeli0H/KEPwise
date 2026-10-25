"use client";

// Ссылки «в новой вкладке» внутри приложения KEPwise (оболочка Capacitor, `mobile/`).
//
// Зачем (25.10): оболочка ЛЮБУЮ ссылку с target="_blank" (и window.open) отдаёт
// в Safari — WKUIDelegate.createWebViewWith у Capacitor зовёт UIApplication.open
// и новое окно не создаёт. У Safari свои куки: там другая локация или вовсе нет
// сессии, и акт передачи, отчёт о ремонте, фото ДТП отвечали «not found» или
// просили войти. Переписывать 38 мест с target="_blank" не нужно — один
// перехватчик кликов на документе:
// - свой адрес (отчёт-HTML, Datenschutz, AVV) — открыть на месте: страницы
//   отчётов несут кнопку «←», плюс свайп от края;
// - файл из Storage (подписанная ссылка: фото, скан, PDF) — забрать и отдать в
//   меню «Поделиться», как делает DownloadLink; на месте открыть нельзя — чужой
//   хост оболочка тоже отдала бы в Safari;
// - чужой сайт (Karten, App Store, портал заказчика) — как раньше, снаружи.
// Вне приложения не делает ничего.
import { useEffect } from "react";
import { downloadFile } from "@/lib/download/client";
import { isNativeApp } from "@/lib/native/bridge";

/** Подписанная ссылка Supabase Storage (фото, сканы, PDF досье). */
function isStorageFile(url: URL): boolean {
  return /\/storage\/v1\/object\//.test(url.pathname);
}

export function NativeLinks() {
  useEffect(() => {
    if (!isNativeApp()) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[target]");
      if (!(a instanceof HTMLAnchorElement) || a.target !== "_blank" || !a.href) return;
      let url: URL;
      try {
        url = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      if (url.origin === location.origin) {
        e.preventDefault();
        location.assign(url.href);
        return;
      }
      if (isStorageFile(url)) {
        e.preventDefault();
        void downloadFile(url.href, {});
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
