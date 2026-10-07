"use client";

// Сторож раскрытых блоков (07.10): «Назад» с карточки машины в группы расхода возвращал
// место списка, но группы стояли свёрнутыми — и возвращать было некуда: длинный раскрытый
// список схлопывался в десяток заголовков. Помним, какие `<details data-keep="…">` открыты,
// по адресу с фильтрами (тот же ключ, что у ScrollKeeper), и раскрываем их снова.
//
// Ставится в конец страницы ПЕРЕД ScrollKeeper: сначала раскрыть, потом листать.
import { useLayoutEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { scrollStorageKey } from "@/lib/layout/scroll-keep";

function read(key: string): string[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function write(key: string, ids: string[]): void {
  try {
    if (ids.length) sessionStorage.setItem(key, JSON.stringify(ids));
    else sessionStorage.removeItem(key);
  } catch {
    /* хранилище недоступно — блоки просто откроются свёрнутыми */
  }
}

export function DetailsKeeper() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useLayoutEffect(() => {
    const key = `kw-open:${scrollStorageKey(pathname, search)}`;
    const all = () => [...document.querySelectorAll<HTMLDetailsElement>("details[data-keep]")];
    const saved = new Set(read(key));
    for (const d of all()) if (d.dataset.keep && saved.has(d.dataset.keep)) d.open = true;
    // `toggle` не всплывает — слушаем на погружении.
    const onToggle = (e: Event) => {
      if (!(e.target instanceof HTMLDetailsElement) || !e.target.dataset.keep) return;
      write(key, all().filter((d) => d.open && d.dataset.keep).map((d) => d.dataset.keep!));
    };
    document.addEventListener("toggle", onToggle, true);
    return () => document.removeEventListener("toggle", onToggle, true);
  }, [pathname, search]);
  return null;
}
