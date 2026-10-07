"use client";

// Память «откуда вошли в раздел с колонкой» для «Назад» на ПК (src/lib/layout/split-origin.ts).
// Живёт в sessionStorage вкладки: переживает полную загрузку страницы (группы расхода ведут
// в карточку машины обычной ссылкой) и не путает две вкладки между собой.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { safeNextPath } from "@/lib/auth/safe-next";
import { nextSplitOrigin, parseSplitOrigin, splitBackHref, type SplitOrigin } from "@/lib/layout/split-origin";

const KEY = "kw-split-origin";
let current: SplitOrigin | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function read(): SplitOrigin | null {
  if (!loaded) {
    loaded = true;
    try {
      current = parseSplitOrigin(sessionStorage.getItem(KEY));
    } catch {
      current = null; // хранилище недоступно — «Назад» просто ведёт на уровень выше
    }
  }
  return current;
}

function write(next: SplitOrigin | null): void {
  if (next === current) return;
  current = next;
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* без памяти — прежнее правило */
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * Откуда пришли на первую страницу документа — по рефереру, и только при настоящем переходе
 * по ссылке. После F5 или «назад» без кэша реферер — адрес, с которого документ загрузили
 * когда-то впервые (ревью стыков 07.10): «Назад» уводил бы в давно пройденную аналитику или
 * на /login. Адрес — через `safeNextPath`: только свой путь.
 */
function sameSiteReferrer(): string | null {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "navigate" || !document.referrer) return null;
    const u = new URL(document.referrer);
    if (u.origin !== window.location.origin) return null;
    const safe = safeNextPath(`${u.pathname}${u.search}`, "");
    return safe || null;
  } catch {
    return null;
  }
}

/**
 * Следит за адресом (с параметрами: вкладка и фильтры аудита — часть места) и обновляет
 * память. Ставится в оболочке под `<Suspense>`: `useSearchParams` без него тянет всю
 * оболочку в клиентский рендер.
 */
export function SplitOriginTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const last = useRef<string | null>(null);
  useEffect(() => {
    const href = search ? `${pathname}?${search}` : pathname;
    const from = last.current ?? sameSiteReferrer();
    if (from !== href) write(nextSplitOrigin(read(), from, pathname));
    last.current = href;
  }, [pathname, search]);
  return null;
}

/** Куда ведёт «Назад» на ПК в разделе с колонкой. До гидратации — на уровень выше. */
export function useSplitBackHref(pathname: string): string {
  const origin = useSyncExternalStore(subscribe, read, () => null);
  return splitBackHref(origin, pathname);
}
