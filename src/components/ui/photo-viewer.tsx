"use client";

// Фото на весь экран (05.10, владелец: «во время передачи показать водителю, что именно
// сфотографировали»). Миниатюра в 64 px годится, чтобы понять, что снимок есть, но не чтобы
// водитель разглядел царапину, с которой соглашается под подписью.
//
// Листается стрелками, свайпом и клавишами ← →; закрывается крестиком, Esc или тапом по
// чёрному полю. Портал: fixed внутри карточек ломается о backdrop-filter оболочки.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";

/** Короче — это тап, а не свайп. */
const SWIPE_PX = 50;

export function PhotoViewer({
  urls,
  startIndex,
  onClose,
}: {
  urls: string[];
  startIndex: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [index, setIndex] = useState(() => Math.min(Math.max(startIndex, 0), urls.length - 1));
  const swipeFrom = useRef<number | null>(null);
  const last = urls.length - 1;
  const go = (step: number) => setIndex((i) => Math.min(Math.max(i + step, 0), last));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    }
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!urls.length) return null;
  const arrow =
    "absolute top-1/2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-2xl text-white hover:bg-white/25";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[95] flex h-[100dvh] select-none items-center justify-center bg-black/95"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onPointerDown={(e) => {
        swipeFrom.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (swipeFrom.current == null) return;
        const dx = e.clientX - swipeFrom.current;
        swipeFrom.current = null;
        if (Math.abs(dx) >= SWIPE_PX) go(dx < 0 ? 1 : -1);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={urls[index]}
        alt=""
        draggable={false}
        className="max-h-[calc(100dvh-6rem)] max-w-full object-contain"
      />
      <button
        type="button"
        onClick={onClose}
        aria-label={t("photoClose")}
        className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] flex size-11 items-center justify-center rounded-full bg-white/15 text-lg text-white hover:bg-white/25"
      >
        ✕
      </button>
      {urls.length > 1 && (
        <>
          {index > 0 && (
            <button type="button" onClick={() => go(-1)} aria-label={t("photoPrev")} className={`${arrow} left-3`}>
              ‹
            </button>
          )}
          {index < last && (
            <button type="button" onClick={() => go(1)} aria-label={t("photoNext")} className={`${arrow} right-3`}>
              ›
            </button>
          )}
          <p className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 rounded-full bg-white/15 px-3 py-1 text-sm tabular-nums text-white">
            {index + 1} / {urls.length}
          </p>
        </>
      )}
    </div>,
    document.body,
  );
}
