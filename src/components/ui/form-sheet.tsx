"use client";

// Шторка с формой поверх списка (29.10, владелец: «+ Закупка» раскрывалась над списком и
// толкала его вниз — «не комфортно»). Снизу на телефоне, по центру на ПК; тап по
// затемнению и Escape — то же, что «Отмена». Пока идёт запись, `onClose` не передают:
// закрыть посреди сохранения нельзя (иначе форма уходила бы «назад» дважды — сама и по фону).
//
// Портал в body обязателен: стеклянная карточка списка с `content-visibility: auto`
// становится точкой отсчёта для `position: fixed` и обрезает всё за своим краем
// (globals.css, меню закупки 29.10).
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const subscribeNoop = () => () => {};

export function FormSheet({
  label,
  onClose,
  children,
}: {
  /** Имя окна для экранного диктора (заголовок рисует сама форма). */
  label: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  // На сервере body нет — портал после гидратации.
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const backdrop = useBackdropDismiss(onClose);
  if (!mounted) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60 lg:items-center lg:p-4"
      {...backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)] lg:max-h-[90dvh] lg:rounded-3xl"
        style={{ background: "var(--card)" }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border lg:hidden" aria-hidden />
        {children}
      </div>
    </div>,
    document.body,
  );
}
