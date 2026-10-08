"use client";

// Колонка списка на ПК свежая без F5 (решение прогулки 03.10 № 5). Server
// actions с `revalidatePath` перерисовывают дерево вместе со слотом, но фото
// подписаны на 60 минут, а статусы «сегодня» меняются в полночь, — поэтому
// сверх того `router.refresh()`: при возврате на вкладку (не чаще раза в
// минуту) и раз в 10 минут. Старые строки видны до прихода новых, без мигания.
// Таймер — только на ПК (окно от 1280): на телефоне колонки нет, а лишние
// запросы в кармане ни к чему. Возврат на вкладку освежает на ЛЮБОЙ ширине
// (/qa 08.10, U2): строка, открытая в новой вкладке, переключает локацию всего
// браузера, и прежняя вкладка без обновления показывала карточку и шапку
// старой локации, а её сохранение отбивалось «не найдено».
//
// Пока человек правит форму в панели карточки (`.split-pane form`), обновления
// нет (U-2, 04.10): смена локации в соседней вкладке делала карточку «не
// найдено» при возврате — вместе с набранным текстом. Метка «правит» ставится
// по `input`/`change` внутри формы и снимается на `submit` и при смене адреса.
// Форма, которая сохраняется на месте обработчиком кнопки `type="button"` (без
// нативного submit), держит метку до смены адреса — колонка в это время не
// освежается по таймеру; принято: правку видно сразу через revalidatePath.
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SPLIT_QUERY } from "@/lib/layout/desktop";

export const REFRESH_MIN_GAP_MS = 60_000;
export const REFRESH_INTERVAL_MS = 10 * 60_000;

export function DesktopRefresh() {
  const router = useRouter();
  const pathname = usePathname();
  // Метка в ref, а не в эффекте таймера: переход по ссылке не должен
  // перезапускать 10-минутный отсчёт и сбрасывать момент последнего обновления.
  const dirty = useRef(false);

  // Смена адреса (в том числе переход Next без нативного submit) снимает метку.
  useEffect(() => {
    dirty.current = false;
  }, [pathname]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const split = () => window.matchMedia(SPLIT_QUERY).matches;
    let last = Date.now();
    const inPaneForm = (e: Event) =>
      e.target instanceof Element && e.target.closest(".split-pane form") !== null;
    const onEdit = (e: Event) => {
      if (inPaneForm(e)) dirty.current = true;
    };
    const onSubmit = (e: Event) => {
      if (inPaneForm(e)) dirty.current = false;
    };
    const refresh = () => {
      if (dirty.current) return;
      last = Date.now();
      router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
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
  }, [router]);
  return null;
}
