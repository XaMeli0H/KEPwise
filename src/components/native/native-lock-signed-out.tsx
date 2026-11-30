"use client";

// Замок приложения (Face ID, iOS) со стороны /login — по образцу `NativePushSignedOut`.
// На экране входа замка быть не должно: под крышкой нет данных, поэтому гостю снимаем её
// и выключаем флаг (защита от ловушки, спек § 3.2). Пока сессия жива (ветка `?signout=1`),
// не трогаем ни крышку, ни флаг: выход ещё может не дойти до сервера (нет связи), и тогда
// свайп «назад» вернул бы прежнюю страницу с данными без Face ID. Крышку снимет страница,
// которая придёт после выхода уже гостевой (решение №166).
// `?signout=1` грузит оболочка после «Выйти» на крышке: при живой сессии страница
// показывает форму выхода (`form[data-signout]`) — отправляем её один раз. Вне приложения — ничего.
import { useEffect, useRef } from "react";
import { isNativeApp } from "@/lib/native/bridge";
import { setLock, unlockCover } from "@/lib/native/biometric-client";

export function NativeLockSignedOut({ signout, guest }: { signout: boolean; guest: boolean }) {
  const sent = useRef(false);
  useEffect(() => {
    if (!isNativeApp()) return;
    if (guest) {
      void unlockCover();
      void setLock(false);
    }
    if (signout && !sent.current) {
      const form = document.querySelector<HTMLFormElement>("form[data-signout]");
      if (form) {
        sent.current = true;
        form.requestSubmit();
      }
    }
  }, [signout, guest]);
  return null;
}
