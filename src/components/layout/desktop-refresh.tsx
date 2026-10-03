"use client";

// Колонка списка на ПК свежая без F5 (решение прогулки 03.10 № 5). Server
// actions с `revalidatePath` перерисовывают дерево вместе со слотом, но фото
// подписаны на 60 минут, а статусы «сегодня» меняются в полночь, — поэтому
// сверх того `router.refresh()`: при возврате на вкладку (не чаще раза в
// минуту) и раз в 10 минут. Старые строки видны до прихода новых, без мигания.
// На телефоне (окно уже 1280) ничего не делает: колонки там нет.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SPLIT_QUERY } from "@/lib/layout/desktop";

export const REFRESH_MIN_GAP_MS = 60_000;
export const REFRESH_INTERVAL_MS = 10 * 60_000;

export function DesktopRefresh() {
  const router = useRouter();
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const split = () => window.matchMedia(SPLIT_QUERY).matches;
    let last = Date.now();
    const refresh = () => {
      last = Date.now();
      router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !split()) return;
      if (Date.now() - last >= REFRESH_MIN_GAP_MS) refresh();
    };
    const timer = setInterval(() => {
      // Скрытая вкладка не обновляется: при возврате её освежит onVisible.
      if (document.visibilityState === "visible" && split()) refresh();
    }, REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);
  return null;
}
