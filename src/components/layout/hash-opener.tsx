"use client";

// Ссылка-якорь на блок внутри свёрнутого `<details>` (из «Итога месяца» к блоку человека в шаге
// «Находки») сама никуда не приведёт: содержимое закрытого `<details>` скрыто. Здесь на загрузке,
// при смене хэша и при нажатии на ссылку `#…` раскрываем цель и все её `<details>`-предки и
// прокручиваем к ней. Раскрытие блока с `data-keep` запоминает `DetailsKeeper` — как при нажатии
// руками; открытое им раньше мы лишь оставляем открытым. Стоит ПОСЛЕ DetailsKeeper.
import { useEffect } from "react";

function reveal(hash: string): HTMLElement | null {
  const id = (() => {
    try {
      return decodeURIComponent(hash.replace(/^#/, ""));
    } catch {
      return "";
    }
  })();
  if (!id) return null;
  const target = document.getElementById(id);
  if (!target) return null;
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement && !el.open) el.open = true;
  }
  return target;
}

export function HashOpener() {
  useEffect(() => {
    const go = (hash: string) => {
      const target = reveal(hash);
      if (target) requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
    };
    if (window.location.hash) go(window.location.hash);
    const onHash = () => go(window.location.hash);
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href^='#']") : null;
      const href = a?.getAttribute("href");
      if (href && href.length > 1) go(href);
    };
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
