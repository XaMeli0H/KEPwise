"use client";

// Фото на весь экран (05.10, владелец: «во время передачи показать водителю, что именно
// сфотографировали»). Миниатюра в 64 px годится, чтобы понять, что снимок есть, но не чтобы
// водитель разглядел царапину, с которой соглашается под подписью.
//
// Листается стрелками, свайпом и клавишами ← →; закрывается крестиком, Esc или тапом по
// чёрному полю. Щипок и двойное касание увеличивают снимок (ZoomPane), «назад» закрывает фото,
// а не страницу под ним (спек 2026-11-28 § 6.7). Портал: fixed внутри карточек ломается о
// backdrop-filter оболочки.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ZoomPane } from "@/components/viewer/zoom-pane";
import { useI18n } from "@/lib/i18n/context";

/** Короче — это тап, а не свайп. */
const SWIPE_PX = 50;

/** Метка нашей записи истории. */
const onTop = () => (window.history.state as { kwPhoto?: boolean } | null)?.kwPhoto === true;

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
  // Собственный размер снимка — ZoomPane вписывает его в окно, но крупнее оригинала не тянет
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const swipeFrom = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const last = urls.length - 1;
  // При увеличении палец двигает снимок, а не листает; на другой снимок размер и масштаб — заново
  const go = (step: number) => {
    if (zoomed) return;
    setNatural(null);
    setIndex((i) => Math.min(Math.max(i + step, 0), last));
  };
  const goRef = useRef(go);
  const closeRef = useRef(onClose);
  useEffect(() => {
    goRef.current = go;
    closeRef.current = onClose;
  });

  // Выход через историю: своя запись сверху — шаг назад, закроет её popstate (иначе запись
  // осталась бы лишним «назад»); её нет сверху — закрываем сами
  const leave = () => (onTop() ? window.history.back() : onClose());
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });

  useEffect(() => {
    // Одна запись на показ, и без адреса: с адресом Next шлёт ACTION_RESTORE и может потерять
    // незавершённое обновление (D1, см. bulk-select.tsx)
    window.history.pushState({ kwPhoto: true }, "");
    let popped = false;
    const onPop = () => {
      popped = true;
      closeRef.current();
    };
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") leaveRef.current();
      if (e.key === "ArrowLeft") goRef.current(-1);
      if (e.key === "ArrowRight") goRef.current(1);
    }
    // Щипок по окну Safari иначе отдал бы увеличению всей страницы
    const root = rootRef.current;
    const stopPageZoom = (e: Event) => e.preventDefault();
    root?.addEventListener("gesturestart", stopPageZoom, { passive: false });
    root?.addEventListener("gesturechange", stopPageZoom, { passive: false });
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      root?.removeEventListener("gesturestart", stopPageZoom);
      root?.removeEventListener("gesturechange", stopPageZoom);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      // Закрыл родитель кодом — наша запись осталась бы лишним «назад»; снимаем, её popstate уже не слушаем
      if (!popped && onTop()) window.history.back();
    };
  }, []);

  if (!urls.length) return null;
  const arrow =
    "absolute top-1/2 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-2xl text-white hover:bg-white/25";

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[95] h-[100dvh] touch-none select-none bg-black/95"
      onPointerDown={(e) => {
        // Второй палец — это щипок, а не свайп
        swipeFrom.current = e.isPrimary === false ? null : e.clientX;
      }}
      onPointerUp={(e) => {
        if (swipeFrom.current == null) return;
        const dx = e.clientX - swipeFrom.current;
        swipeFrom.current = null;
        if (Math.abs(dx) >= SWIPE_PX) go(dx < 0 ? 1 : -1);
      }}
    >
      {/* ZoomPane закрывает чёрное поле, поэтому «тап по чёрному» — клик по нему, не по снимку */}
      <div
        className="absolute inset-0"
        onClick={(e) => {
          if (e.target instanceof HTMLImageElement || zoomed) return;
          leave();
        }}
      >
        <ZoomPane key={index} fit contentSize={natural} onZoomSettled={(scale) => setZoomed(scale > 1)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={urls[index]}
            alt=""
            draggable={false}
            onLoad={(e) =>
              setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
            }
            className="size-full object-contain"
          />
        </ZoomPane>
      </div>
      <button
        type="button"
        onClick={leave}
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
