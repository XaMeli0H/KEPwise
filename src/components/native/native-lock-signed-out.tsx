"use client";

// Замок приложения (Face ID, iOS) со стороны /login — по образцу `NativePushSignedOut`.
// На экране входа замка быть не должно: под крышкой нет данных, поэтому снимаем её и
// выключаем флаг (защита от ловушки, спек § 3.2). Флаг выключаем только гостю: пока
// сессия жива (ветка `?signout=1`), замок не снимаем — /login?signout=1 мог открыть
// кто угодно, а флаг выключится, когда после выхода страница придёт уже гостевой.
// `?signout=1` грузит оболочка после «Выйти» на крышке: при живой сессии страница
// показывает форму выхода (`form[data-signout]`) — отправляем её один раз. Вне приложения — ничего.
import { useEffect, useRef } from "react";
import { isNativeApp } from "@/lib/native/bridge";
import { setLock, unlockCover } from "@/lib/native/biometric-client";

export function NativeLockSignedOut({ signout, guest }: { signout: boolean; guest: boolean }) {
  const sent = useRef(false);
  useEffect(() => {
    if (!isNativeApp()) return;
    void unlockCover();
    if (guest) void setLock(false);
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
