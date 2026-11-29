"use client";

// Фото на весь экран (05.10, владелец: «во время передачи показать водителю, что именно
// сфотографировали»). Миниатюра в 64 px годится, чтобы понять, что снимок есть, но не чтобы
// водитель разглядел царапину, с которой соглашается под подписью.
//
// Листается стрелками, свайпом и клавишами ← →; закрывается крестиком, Esc или тапом по
// чёрному полю. Щипок и двойное касание увеличивают снимок (ZoomPane), «назад» закрывает фото,
// а не страницу под ним (спек 2026-11-28 § 6.7). Портал: fixed внутри карточек ломается о
// backdrop-filter оболочки. Снимок не загрузился (адрес мёртвый) — текст, а не чёрное поле.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LEDGER_STATE_KEY } from "@/components/layout/history-ledger";
import { useBoxSize, ZoomPane } from "@/components/viewer/zoom-pane";
import { useI18n } from "@/lib/i18n/context";
import { stopPageZoom } from "@/lib/viewer/page-zoom";

/** Короче — это тап, а не свайп. */
const SWIPE_PX = 50;

/** Окно двойного касания: чёрное поле закрываем не сразу, чтобы двойной тап не закрыл и не «призрачно» тапнул под ним. */
const DOUBLE_TAP_MS = 300;
/** Запас сверху и снизу при масштабе 1 (как было до ZoomPane): под снимком счётчик «1 / 3». */
const INSET_PX = 96;

type Entry = { key: unknown };
const histState = () => window.history.state as Record<string, unknown> | null;
/** Наша запись сверху? Ключ книги истории Next не стирает при router.refresh() (метку kwPhoto
 *  стирает), поэтому сравниваем его, как FileViewerHost; без книги — по метке. */
const onTop = (e: Entry | null) =>
  e && e.key !== undefined ? histState()?.[LEDGER_STATE_KEY] === e.key : histState()?.kwPhoto === true;

type Props = {
  urls: string[];
  startIndex: number;
  onClose: () => void;
};

export function PhotoViewer(props: Props) {
  // Пустой список — показывать нечего: ни записи в истории, ни запертой прокрутки страницы
  if (!props.urls.length) return null;
  return <PhotoViewerOpen {...props} />;
}

function PhotoViewerOpen({ urls, startIndex, onClose }: Props) {
  const { t } = useI18n();
  const [index, setIndex] = useState(() => Math.min(Math.max(startIndex, 0), urls.length - 1));
  // Собственный размер снимка — ZoomPane вписывает его в окно, но крупнее оригинала не тянет
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  // Адрес, который не загрузился: на его месте — текст; другой снимок пробует свой
  const [broken, setBroken] = useState<string | null>(null);
  const swipeFrom = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const area = useBoxSize(areaRef);
  const entry = useRef<Entry | null>(null);
  const leaving = useRef(false);
  const backTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomedAt = useRef(0);
  const last = urls.length - 1;
  // При увеличении палец двигает снимок, а не листает; на другой снимок размер и масштаб — заново
  const go = (step: number) => {
    if (zoomed) return;
    // На краю снимок тот же: сброс размера спрятал бы его навсегда — onLoad второй раз не придёт
    const next = Math.min(Math.max(index + step, 0), last);
    if (next === index) return;
    setNatural(null);
    setIndex(next);
  };
  const goRef = useRef(go);
  const closeRef = useRef(onClose);
  useEffect(() => {
    goRef.current = go;
    closeRef.current = onClose;
  });

  // Выход через историю: своя запись сверху — шаг назад, закроет её popstate (иначе запись
  // осталась бы лишним «назад»); её нет сверху — закрываем сами. Второй выход до popstate —
  // не второй back(): он увёл бы с карточки
  const leave = () => {
    if (leaving.current) return;
    if (onTop(entry.current)) {
      leaving.current = true;
      window.history.back();
    } else onClose();
  };
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });

  useEffect(() => {
    // Одна запись на показ, и без адреса: с адресом Next шлёт ACTION_RESTORE и может потерять
    // незавершённое обновление (D1, см. bulk-select.tsx)
    // Запись одна и в StrictMode: имитация перемонтирования в dev не кладёт вторую, а отложенный
    // back() прошлого запуска снимаем (иначе он закрыл бы только что открытое фото)
    if (backTimer.current) clearTimeout(backTimer.current);
    backTimer.current = null;
    if (!entry.current) {
      window.history.pushState({ kwPhoto: true }, "");
      entry.current = { key: histState()?.[LEDGER_STATE_KEY] };
    }
    const onPop = () => {
      entry.current = null;
      leaving.current = false;
      closeRef.current();
    };
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") leaveRef.current();
      if (e.key === "ArrowLeft") goRef.current(-1);
      if (e.key === "ArrowRight") goRef.current(1);
    }
    // Щипок по окну Safari иначе отдал бы увеличению всей страницы; уже увеличенную страницу
    // жест не держит: её надо суметь вернуть к 1 (page-zoom.ts)
    const root = rootRef.current;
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
      if (tapTimer.current) clearTimeout(tapTimer.current);
      tapTimer.current = null;
      // Закрыл родитель кодом — наша запись осталась бы лишним «назад»; снимаем, её popstate уже
      // не слушаем. С задержкой: в StrictMode следом придёт повторный запуск и отменит её
      backTimer.current = setTimeout(() => {
        backTimer.current = null;
        if (entry.current && !leaving.current && onTop(entry.current)) window.history.back();
        entry.current = null;
      }, 0);
    };
  }, []);

  const src = urls[index];
  // При масштабе 1 — с запасом под счётчик, как раньше; увеличенное занимает весь экран
  const fitted =
    natural && area && area.width > 0 && area.height > INSET_PX
      ? (() => {
          const k = Math.min(area.width / natural.width, (area.height - INSET_PX) / natural.height, 1);
          return { width: natural.width * k, height: natural.height * k };
        })()
      : null;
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
        ref={areaRef}
        className="absolute inset-0"
        onClick={(e) => {
          // Клик двойного касания, что только что увеличило или вернуло снимок, — не «тап по чёрному»
          if (Date.now() - zoomedAt.current < DOUBLE_TAP_MS) return;
          if (e.target instanceof HTMLImageElement || zoomed) return;
          // Второй тап в окне — двойное касание, а не закрытие
          if (tapTimer.current) {
            clearTimeout(tapTimer.current);
            tapTimer.current = null;
            return;
          }
          tapTimer.current = setTimeout(() => {
            tapTimer.current = null;
            leaveRef.current();
          }, DOUBLE_TAP_MS);
        }}
      >
        {broken === src ? (
          <div className="flex size-full items-center justify-center px-6 text-center text-white">
            <p className="max-w-md">{t("viewerCantShow")}</p>
          </div>
        ) : (
          // Пока размер снимка неизвестен, скрыт: иначе кадр он стоит растянутым на весь экран
          <div className={natural ? "size-full" : "invisible size-full"}>
          <ZoomPane key={index} contentSize={fitted} onZoomSettled={(scale) => {
              // Двойное касание по чёрному уже сработало как зум: отложенное закрытие от первого тапа снимаем
              if (tapTimer.current) clearTimeout(tapTimer.current);
              tapTimer.current = null;
              zoomedAt.current = Date.now();
              setZoomed(scale > 1);
            }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt=""
              draggable={false}
              onLoad={(e) =>
                setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
              }
              onError={() => setBroken(src)}
              className="size-full object-contain"
            />
          </ZoomPane>
          </div>
        )}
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
