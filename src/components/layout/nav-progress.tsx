"use client";

// Полоска загрузки вверху экрана на время перехода.
//
// С 25.09 строки длинных списков не предзагружают карточки (лавина
// предзагрузок — list-prefetch.test.ts). Цена — после нажатия на строку карточка
// едет с сервера по нажатию, и на медленном мобильном интернете полсекунды-секунду
// на экране не происходит ничего: похоже на зависание, и человек жмёт ещё раз.
// Полоска говорит «нажатие принято, грузится» — для любого перехода по ссылке,
// включая смену вкладки или открытие формы через параметры адреса.
//
// Появляется не сразу, а через SHOW_AFTER_MS: мгновенный переход (из кеша
// роутера) не должен мигать. Гаснет, когда сменился адрес; если адрес так и не
// сменился (переход отменили, ошибка), — сама через GIVE_UP_MS.
//
// Своя граница `loading.tsx` у карточек эту задачу не решает: Next заново
// показывает её при каждой смене параметров адреса, и логотип мигал бы вместо
// карточки при каждом открытии формы (?edit=1).
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

const SHOW_AFTER_MS = 120;
const GIVE_UP_MS = 8_000;

let pending = false;
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  if (pending === v) return;
  pending = v;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

let showTimer: ReturnType<typeof setTimeout> | undefined;
let giveUpTimer: ReturnType<typeof setTimeout> | undefined;
const stop = () => {
  clearTimeout(showTimer);
  clearTimeout(giveUpTimer);
  set(false);
};

/** Клик уводит на другой адрес этого приложения (путь или параметры), здесь же. */
function navigates(e: MouseEvent): boolean {
  // defaultPrevented здесь не смотрим: <Link> из Next сам отменяет клик, чтобы
  // перейти без перезагрузки, — по нему отсекался бы КАЖДЫЙ переход.
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!a || a.hasAttribute("download")) return false;
  const target = a.getAttribute("target");
  if (target && target !== "_self") return false;
  const href = a.getAttribute("href") ?? "";
  if (!href.startsWith("/") && !href.startsWith("?")) return false;
  // Выгрузки (/api/…) — это файл, а не страница: адрес не сменится, полоска
  // висела бы до GIVE_UP_MS.
  if (href.startsWith("/api/")) return false;
  const next = new URL(href, location.href);
  return next.pathname + next.search !== location.pathname + location.search;
}

export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const active = useSyncExternalStore(subscribe, () => pending, () => false);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!navigates(e)) return;
      stop();
      showTimer = setTimeout(() => set(true), SHOW_AFTER_MS);
      giveUpTimer = setTimeout(stop, GIVE_UP_MS);
    };
    // Захват, как у трекера (activity-tracker.tsx): клик виден раньше, чем его
    // обработает ссылка. Если переход кто-то отменил, полоску погасит GIVE_UP_MS.
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", stop);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", stop);
    };
  }, []);

  // Адрес сменился — переход состоялся.
  useEffect(() => {
    stop();
  }, [pathname, search]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-x-0 z-[60] h-0.5 overflow-hidden transition-opacity duration-200 ${active ? "opacity-100" : "opacity-0"}`}
      style={{ top: "env(safe-area-inset-top, 0px)" }}
    >
      {active && <div className="nav-progress h-full bg-blue-500" />}
    </div>
  );
}
