"use client";

import { useEffect } from "react";
import { callNative, hasNativePlugin, isNativeApp } from "@/lib/native/bridge";
import { SPLASH_WAIT_MS, screenSettled } from "@/lib/native/splash";

/**
 * Убирает заставку приложения, когда первый экран дорисован (правило — lib/native/splash.ts).
 * В браузере и в приложении для Windows ничего не делает. Стоит в корневом layout: работает
 * и на входе, и в оболочке.
 */
export function NativeSplash() {
  useEffect(() => {
    if (!isNativeApp() || !hasNativePlugin("SplashScreen")) return;
    const started = performance.now();
    let timer = 0;
    const check = () => {
      if (screenSettled(document, window.innerHeight) || performance.now() - started > SPLASH_WAIT_MS) {
        void callNative("SplashScreen", "hide", { fadeOutDuration: 200 }).catch(() => {});
        return;
      }
      timer = window.setTimeout(check, 80);
    };
    // Первый замер — после кадра: скелетон страницы должен успеть попасть в разметку.
    timer = window.setTimeout(check, 50);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}
