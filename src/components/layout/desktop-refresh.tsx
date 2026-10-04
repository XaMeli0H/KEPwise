"use client";

// Колонка списка на ПК свежая без F5 (решение прогулки 03.10 № 5). Server
// actions с `revalidatePath` перерисовывают дерево вместе со слотом, но фото
// подписаны на 60 минут, а статусы «сегодня» меняются в полночь, — поэтому
// сверх того `router.refresh()`: при возврате на вкладку (не чаще раза в
// минуту) и раз в 10 минут. Старые строки видны до прихода новых, без мигания.
// На телефоне (окно уже 1280) ничего не делает: колонки там нет.
//
// Пока человек правит форму в панели карточки (`.split-pane form`), обновления
// нет (U-2, 04.10): смена локации в соседней вкладке делала карточку «не
// найдено» при возврате — вместе с набранным текстом. Метка «правит» ставится
// по `input`/`change` внутри формы и снимается на `submit` и при смене адреса.
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SPLIT_QUERY } from "@/lib/layout/desktop";

export const REFRESH_MIN_GAP_MS = 60_000;
export const REFRESH_INTERVAL_MS = 10 * 60_000;

export function DesktopRefresh() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const split = () => window.matchMedia(SPLIT_QUERY).matches;
    let last = Date.now();
    let dirty = false;
    const inPaneForm = (e: Event) =>
      e.target instanceof Element && e.target.closest(".split-pane form") !== null;
    const onEdit = (e: Event) => {
      if (inPaneForm(e)) dirty = true;
    };
    const onSubmit = (e: Event) => {
      if (inPaneForm(e)) dirty = false;
    };
    const refresh = () => {
      if (dirty) return;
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
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("submit", onSubmit, true);
    };
    // Смена адреса пересоздаёт эффект — и метка «правит» сбрасывается вместе с ним.
  }, [router, pathname]);
  return null;
}
