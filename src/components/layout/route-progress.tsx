"use client";

// Тонкая акцентная полоска сверху при переходах между разделами.
// Старт — клик по внутренней ссылке (Link рендерится в <a>), финиш — смена
// pathname. Роутер событий навигации не отдаёт, поэтому слушаем клики
// в capture-фазе; модифицированные клики и внешние ссылки игнорируем.
// Финиш не резкий: плавный проезд до 100% + мягкое затухание (CSS .done).
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

export function RouteProgress() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const startedFor = useRef<string | null>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("target") === "_blank" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href") ?? "";
      if (!href.startsWith("/")) return;
      const nextPath = href.split("?")[0].split("#")[0];
      if (!nextPath || nextPath === window.location.pathname) return;
      startedFor.current = nextPath;
      setPhase("running");
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Навигация завершилась — плавно доводим полоску до 100% и гасим.
  useEffect(() => {
    if (startedFor.current === null) return;
    startedFor.current = null;
    setPhase("done");
    const t = setTimeout(() => setPhase("idle"), 1200);
    return () => clearTimeout(t);
  }, [pathname]);

  return (
    <div className={`route-progress ${phase === "running" ? "running" : phase === "done" ? "done" : ""}`} aria-hidden="true">
      <span />
    </div>
  );
}
