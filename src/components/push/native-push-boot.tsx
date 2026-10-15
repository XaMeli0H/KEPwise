"use client";

// Нативный push в приложении KEPwise (203, iOS) — фоновая часть без экрана.
//  * `NativePushBoot` (оболочка (app)): при запуске тихо обновляет токен APNs,
//    слушает тап по уведомлению (→ свой путь из `url` полной загрузкой, как
//    `sw.js`: адреса напоминаний идут через `/locations/open`, который ставит
//    cookie локации, — переход роутером её бы не увидел), держит значок на иконке
//    равным `chat_unread_badge()` — при старте, при возврате в приложение и когда
//    меняется счётчик непрочитанного чата. Вне приложения — ничего.
//  * `NativePushSignedOut` (/login): значок убрать. Отметки «включено здесь»
//    НЕ трогаем: на /login попадают и по истёкшей сессии, когда push продолжает
//    приходить; строку, убранную выходом, отметка переживёт, и следующий запуск
//    (`refreshNativePush` → null) сотрёт её сам. Тап по уведомлению без сессии —
//    вход с `next` на адрес уведомления.
import { useEffect } from "react";
import { chatClient, subscribeUnread } from "@/lib/chat/live-client";
import { isNativeApp } from "@/lib/native/bridge";
import { readPushMode } from "@/lib/push/client";
import {
  nativePushEnabledHere,
  refreshNativePush,
  setAppBadge,
  startNativePushListeners,
} from "@/lib/push/native-client";

const BADGE_DEBOUNCE_MS = 800;

export function NativePushBoot({ userId }: { userId: string }) {
  useEffect(() => {
    if (readPushMode() !== "native") return;
    let alive = true;
    let offTap: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;

    void refreshNativePush(userId);
    void startNativePushListeners((path) => location.assign(path))
      .then((off) => {
        if (alive) offTap = off;
        else off();
      })
      .catch(() => undefined);

    // Значок — только у того, кто включил push здесь: без разрешения iOS его
    // всё равно не покажет, а с чужой отметкой (общий планшет) — врал бы.
    const syncBadge = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!nativePushEnabledHere(userId)) return;
        void chatClient()
          .then((s) => s.rpc("chat_unread_badge"))
          .then(({ data, error }) => {
            if (!error && typeof data === "number" && alive) return setAppBadge(data);
          })
          .catch(() => undefined);
      }, BADGE_DEBOUNCE_MS);
    };
    syncBadge();
    const offUnread = subscribeUnread(syncBadge);
    const onVisible = () => {
      if (document.visibilityState === "visible") syncBadge();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      offTap();
      offUnread();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId]);

  return null;
}

export function NativePushSignedOut() {
  useEffect(() => {
    if (!isNativeApp()) return;
    void setAppBadge(0);
    let alive = true;
    let off: () => void = () => {};
    void startNativePushListeners((path) => {
      const next = `/login?next=${encodeURIComponent(path)}`;
      if (`${location.pathname}${location.search}` !== next) location.replace(next);
    })
      .then((o) => {
        if (alive) off = o;
        else o();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return null;
}
