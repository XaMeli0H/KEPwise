"use client";

// Заранее греет карту у людей с КЕПгео: после первого экрана и паузы грузит
// скрипт MapKit и берёт токен, чтобы карта открывалась без ожидания. Тем,
// у кого КЕПгео нет, и при «экономии трафика» — ничего.
import { useEffect } from "react";
import { preloadMapkit } from "@/lib/maps/mapkit-client";

const IDLE_MS = 2_000;

export function MapkitPreload({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const run = () => {
      preloadMapkit().catch(() => {});
    };
    // Простой браузера, но не раньше IDLE_MS: сначала страница.
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 3_000 });
      else run();
    }, IDLE_MS);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, [enabled]);

  if (!enabled) return null;
  return (
    <>
      <link rel="preconnect" href="https://cdn.apple-mapkit.com" crossOrigin="anonymous" />
      <link rel="preconnect" href="https://api.apple-mapkit.com" crossOrigin="anonymous" />
    </>
  );
}
