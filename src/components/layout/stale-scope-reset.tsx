"use client";

// Протухшая метка «Все локации» (/qa 08.10, T2): кука «all» есть, а сессия общий
// вид не приняла (локация осталась одна, сняли право). Кука живёт 400 дней, и
// пока человек ходит по разрешённым страницам, её никто не снимал: вернули
// вторую локацию — общий вид включился сам, без выбора. Оболочка рисует этот
// компонент по `session.staleScope`; он один раз фоном зовёт POST
// /locations/pick/reset — кука снята, без перехода и без нового ожидания в layout.
import { useEffect, useRef } from "react";

export function StaleScopeReset() {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void fetch("/locations/pick/reset", { method: "POST", credentials: "same-origin" }).catch(() => {});
  }, []);
  return null;
}
