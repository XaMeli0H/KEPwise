"use client";

// Общее у просмотра (file-viewer.tsx) и его кадра в оболочке (file-viewer-host.tsx): кнопки
// «Поделиться»/«Скачать» с «готовлю», ошибка «Поделиться», которая уходит сама, и свайп «назад» от
// края. Кадр не может импортировать file-viewer.tsx — тот втянул бы в оболочку весь просмотр;
// этот модуль лёгкий: значки, AppIcon и правило свайпа и так в оболочке.

import { useEffect, useRef, useState } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { canSaveFile, canShareFile, saveFile, shareFile } from "@/lib/download/client";
import { useI18n } from "@/lib/i18n/context";
import { edgeSwipeBackAllowed } from "@/lib/layout/edge-swipe";
import { isNativeApp } from "@/lib/native/bridge";
import { isStandalone } from "@/lib/pwa/install";
import { screenX } from "@/lib/viewer/page-zoom";

/** Свайп «назад» на ярлыке iPhone: начат у самого края и ушёл вправо достаточно далеко. */
const EDGE_PX = 24;
const EDGE_SWIPE_PX = 80;
/** Ошибка «Поделиться» висит столько, потом уходит сама — документ под ней нужнее. */
const SHARE_ERROR_MS = 6000;

export const ROUND =
  "flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-60";
export const PILL =
  "flex h-11 items-center gap-2 rounded-full bg-white/15 px-5 text-sm font-medium text-white hover:bg-white/25 disabled:opacity-60";

function Spinner() {
  return <span className="size-5 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />;
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
      <path d="M12 3v12" />
      <path d="m8 7 4-4 4 4" />
      <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </svg>
  );
}

/** «Поделиться» и «Скачать» — каждая только там, где работает (canShareFile/canSaveFile). */
export function Actions({ file, busy, onShare, labeled }: { file: File; busy: boolean; onShare: (f: File) => void; labeled: boolean }) {
  const { t } = useI18n();
  const share = canShareFile(file);
  const save = canSaveFile();
  return (
    <>
      {share && (
        <button
          type="button"
          onClick={() => onShare(file)}
          disabled={busy}
          aria-busy={busy}
          aria-label={labeled ? undefined : t("viewerShare")}
          className={labeled ? PILL : ROUND}
        >
          {busy ? <Spinner /> : <ShareIcon />}
          {labeled && t("viewerShare")}
        </button>
      )}
      {save && (
        <button
          type="button"
          onClick={() => saveFile(file)}
          aria-label={labeled ? undefined : t("viewerDownload")}
          className={labeled ? PILL : ROUND}
        >
          <AppIcon name="download" />
          {labeled && t("viewerDownload")}
        </button>
      )}
    </>
  );
}

/**
 * «Поделиться» внутри просмотра (спек § 6.4): пока файл пишется — «готовлю», и второй раз кнопка
 * не нажимается; отказ — словами на SHARE_ERROR_MS, потом уходит сам. Всё — про показанный файл
 * (`file`): следующий начинает с чистого листа, а если за время «готовлю» просмотр закрыли (✕,
 * «назад») или сменили, меню уже не открывается (wanted).
 */
export function useShare(file: File | null): { busy: boolean; errorKey: string | null; share: (f: File) => void } {
  const { t } = useI18n();
  const [sharing, setSharing] = useState<File | null>(null);
  const [shareError, setShareError] = useState<{ file: File; key: string } | null>(null);
  const shownRef = useRef<File | null>(null);
  useEffect(() => {
    shownRef.current = file;
  });
  useEffect(
    () => () => {
      shownRef.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!shareError) return;
    const id = setTimeout(() => setShareError(null), SHARE_ERROR_MS);
    return () => clearTimeout(id);
  }, [shareError]);

  async function share(f: File) {
    if (sharing) return;
    setSharing(f);
    setShareError(null);
    try {
      await shareFile(f, () => shownRef.current === f);
    } catch (e) {
      // Свой код словаря — его текст; сырой текст браузера или оболочки человеку ни к чему
      const code = e instanceof Error ? e.message : "";
      setShareError({ file: f, key: code && t(code) !== code ? code : "dlErrBuild" });
    } finally {
      setSharing((cur) => (cur === f ? null : cur));
    }
  }

  return {
    busy: file !== null && sharing === file,
    errorKey: file !== null && shareError?.file === file ? shareError.key : null,
    share: (f) => void share(f),
  };
}

/** Отказ «Поделиться» — плашкой поверх документа (родитель — `relative`). */
export function ShareError({ errorKey }: { errorKey: string | null }) {
  const { tError } = useI18n();
  if (!errorKey) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">
      <p role="alert" className="max-w-md rounded-xl bg-red-600/90 px-3 py-2 text-center text-sm text-white">
        {tError(errorKey)}
      </p>
    </div>
  );
}

/**
 * Свайп «назад» от левого края — там, где системного нет (ярлык iPhone «Домой»): просмотр и его
 * кадр — порталы вне оболочки, её жест сюда не доходит. В приложении «назад» от края даёт WebKit —
 * свой жест сделал бы второй шаг (edgeSwipeBackAllowed). Край и путь пальца — в точках экрана
 * (page-zoom.ts): у увеличенной щипком страницы clientX — в раскладке. Увеличенное (`data-zoomed`)
 * палец двигает, а не уводит «назад».
 */
export function useEdgeSwipeBack(onBack: () => void): {
  onTouchStart: (e: React.TouchEvent) => void;
  onTouchEnd: (e: React.TouchEvent) => void;
} {
  const edge = useRef<{ x: number; y: number; t: number } | null>(null);
  return {
    onTouchStart(e) {
      edge.current = null;
      if (e.touches.length !== 1) return;
      const p = e.touches[0];
      const x = screenX(p.clientX);
      if (x > EDGE_PX) return;
      if (e.target instanceof Element && e.target.closest("[data-zoomed]")) return;
      const standalone = isStandalone(
        window.matchMedia?.("(display-mode: standalone)").matches ?? false,
        (navigator as Navigator & { standalone?: boolean }).standalone,
      );
      if (!edgeSwipeBackAllowed({ nativeApp: isNativeApp(), standalone })) return;
      edge.current = { x, y: p.clientY, t: Date.now() };
    },
    onTouchEnd(e) {
      const s = edge.current;
      edge.current = null;
      const p = e.changedTouches[0];
      if (!s || !p) return;
      const dx = screenX(p.clientX) - s.x;
      // По вертикали — тот же масштаб, что по горизонтали: сравниваем направления
      const dy = (p.clientY - s.y) * (window.visualViewport?.scale ?? 1);
      if (dx >= EDGE_SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.8 && Date.now() - s.t < 600) onBack();
    },
  };
}
