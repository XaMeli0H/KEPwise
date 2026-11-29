"use client";

// Просмотр файла на весь экран — телефон, планшет и старое приложение (спек 2026-11-28 § 6.4):
// как в Telegram, документ внутри KEPwise, а «Поделиться» — кнопкой, когда нужно. Портал в body,
// слой выше плашки скачивания и нижних листов. Сам ничего не грузит: загрузку, файл и ошибку
// приносит хост (file-viewer-host.tsx); ✕, Esc и свайп от края зовут onClose, а «назад» и
// история — дело хоста. Не вышло показать — текст и прежний путь кнопками, не пустой экран.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "@/components/ui/app-icon";
import { canSaveFile, canShareFile, saveFile, shareFile } from "@/lib/download/client";
import { useI18n } from "@/lib/i18n/context";
import { edgeSwipeBackAllowed } from "@/lib/layout/edge-swipe";
import { isNativeApp } from "@/lib/native/bridge";
import { isStandalone } from "@/lib/pwa/install";
import { screenX, stopPageZoom } from "@/lib/viewer/page-zoom";
import type { ViewerState } from "@/lib/viewer/store";
import type { Box } from "@/lib/viewer/zoom";
import { Opening, PdfPane } from "./pdf-pane";
import { ZoomPane } from "./zoom-pane";

/** Свайп «назад» на ярлыке iPhone: начат у самого края и ушёл вправо достаточно далеко. */
const EDGE_PX = 24;
const EDGE_SWIPE_PX = 80;
/** Ошибка «Поделиться» висит столько, потом уходит сама — документ под ней нужнее. */
const SHARE_ERROR_MS = 6000;

const ROUND =
  "flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-60";
const PILL =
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

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

/** «Поделиться» и «Скачать» — каждая только там, где работает (canShareFile/canSaveFile). */
function Actions({ file, busy, onShare, labeled }: { file: File; busy: boolean; onShare: (f: File) => void; labeled: boolean }) {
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

function Message({ children }: { children: ReactNode }) {
  return (
    <div className="flex size-full touch-none flex-col items-center justify-center gap-4 px-6 pb-[env(safe-area-inset-bottom)] text-center">
      {children}
    </div>
  );
}

function ImagePane({ file, onFail }: { file: File; onFail: () => void }) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [own, setOwn] = useState<Box | null>(null);
  // Пока картинка не разобрана — «Открываю…», а не пустое чёрное поле
  const [loaded, setLoaded] = useState(false);
  // Адрес живёт, пока показан этот файл: закрыли или сменили — отзываем. До первого кадра —
  // чтобы картинка начала грузиться сразу, а не кадром позже
  useLayoutEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    const url = URL.createObjectURL(file);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <>
      <div className={loaded ? "size-full" : "invisible size-full"}>
        <ZoomPane contentSize={own} fit>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            alt={file.name}
            draggable={false}
            className="block size-full select-none object-contain [-webkit-touch-callout:none]"
            onLoad={(e) => {
              const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
              if (width > 0 && height > 0) setOwn({ width, height });
              setLoaded(true);
            }}
            onError={onFail}
          />
        </ZoomPane>
      </div>
      {!loaded && <Opening overlay />}
    </>
  );
}

export function FileViewer({
  state,
  onClose,
  onRefresh,
}: {
  state: Exclude<ViewerState, { kind: "closed" }>;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { t, tError } = useI18n();
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Итоговое имя от сервера, а не подпись ссылки, по которой нажали
  const title = state.kind === "open" ? state.file.name : state.name;
  const file = state.kind === "open" ? state.file : null;

  // «Не вышло показать» и «Поделиться» — про этот файл: следующий начинает с чистого листа.
  // Просмотр сам такой файл не показывает (viewer: null — тип не его или нужен свежий тап для
  // «Поделиться») — сразу текст и кнопки
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const [sharing, setSharing] = useState<File | null>(null);
  const [shareError, setShareError] = useState<{ file: File; key: string } | null>(null);
  const failed = file !== null && (failedFile === file || (state.kind === "open" && state.viewer === null));
  const busy = file !== null && sharing === file;
  const errorKey = file !== null && shareError?.file === file ? shareError.key : null;

  const closeLatest = useRef(onClose);
  useEffect(() => {
    closeLatest.current = onClose;
  });
  // Какой файл показан сейчас: «Поделиться» в приложении сперва пишет файл в кэш («готовлю»), и
  // если за это время просмотр закрыли (✕, «назад») или сменили, меню уже не открывается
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
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Страница под просмотром недоступна ни Tab, ни диктору (как ModalInert, урок 11.10)
    const shell = document.querySelector<HTMLElement>(".app-root");
    const wasInert = shell?.hasAttribute("inert") ?? false;
    shell?.setAttribute("inert", "");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLatest.current();
    };
    window.addEventListener("keydown", onKey);
    // Щипок в любом месте просмотра (шапка, поля у «чёлки») Safari иначе отдал бы увеличению
    // всей страницы — и ✕ уехал бы за край экрана. Уже увеличенную страницу жест не держит:
    // её надо суметь вернуть к 1 (page-zoom.ts)
    const dialog = dialogRef.current;
    dialog?.addEventListener("gesturestart", stopPageZoom, { passive: false });
    dialog?.addEventListener("gesturechange", stopPageZoom, { passive: false });
    return () => {
      dialog?.removeEventListener("gesturestart", stopPageZoom);
      dialog?.removeEventListener("gesturechange", stopPageZoom);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (shell && !wasInert) shell.removeAttribute("inert");
      // Фокус — на то, чем открыли, когда страница снова доступна
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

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

  // Свайп «назад» от края на ярлыке iPhone: просмотр — портал вне оболочки, её жест сюда не
  // доходит. В приложении «назад» от края даёт WebKit — свой жест сделал бы второй шаг. Край и
  // путь пальца — в точках экрана: у увеличенной щипком страницы clientX — в раскладке
  const edge = useRef<{ x: number; y: number; t: number } | null>(null);
  function onTouchStart(e: React.TouchEvent) {
    edge.current = null;
    if (e.touches.length !== 1) return;
    const p = e.touches[0];
    const x = screenX(p.clientX);
    if (x > EDGE_PX) return;
    // Увеличенное палец двигает, а не уводит «назад»
    if (e.target instanceof Element && e.target.closest("[data-zoomed]")) return;
    const standalone = isStandalone(
      window.matchMedia?.("(display-mode: standalone)").matches ?? false,
      (navigator as Navigator & { standalone?: boolean }).standalone,
    );
    if (!edgeSwipeBackAllowed({ nativeApp: isNativeApp(), standalone })) return;
    edge.current = { x, y: p.clientY, t: Date.now() };
  }
  function onTouchEnd(e: React.TouchEvent) {
    const s = edge.current;
    edge.current = null;
    const p = e.changedTouches[0];
    if (!s || !p) return;
    const dx = screenX(p.clientX) - s.x;
    // По вертикали — тот же масштаб, что по горизонтали: сравниваем направления
    const dy = (p.clientY - s.y) * (window.visualViewport?.scale ?? 1);
    if (dx >= EDGE_SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.8 && Date.now() - s.t < 600) onClose();
  }

  let body: ReactNode;
  if (state.kind === "loading") {
    body = <Opening />;
  } else if (state.kind === "error") {
    body = (
      <Message>
        <p role="alert" className="max-w-md">
          {tError(state.key)}
        </p>
        {state.refresh && (
          <button type="button" onClick={onRefresh} className={PILL}>
            {t("viewerRefresh")}
          </button>
        )}
      </Message>
    );
  } else if (failed) {
    body = (
      <Message>
        <p className="max-w-md">{t("viewerCantShow")}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Actions file={state.file} busy={busy} onShare={share} labeled />
        </div>
      </Message>
    );
  } else {
    const shown = state.file;
    const fail = () => setFailedFile(shown);
    body =
      state.viewer === "pdf" ? (
        <PdfPane key={state.seq} file={shown} page={state.page} onFail={fail} />
      ) : (
        <ImagePane key={state.seq} file={shown} onFail={fail} />
      );
  }

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[96] flex h-[100dvh] select-none flex-col bg-black/95 text-white"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="flex shrink-0 touch-none items-center gap-2 pb-2 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h2 className="min-w-0 flex-1 truncate text-base font-medium">{title}</h2>
        {file && !failed && <Actions file={file} busy={busy} onShare={share} labeled={false} />}
        <button ref={closeRef} type="button" onClick={onClose} aria-label={t("photoClose")} className={ROUND}>
          <CloseIcon />
        </button>
      </div>
      {/* Поля — под «чёлкой», когда телефон в браузере повернули. touch-none: щипок в полях не
          увеличивает страницу; прокрутке PDF не мешает — окно прокрутки ставит свой touch-action */}
      <div className="relative min-h-0 flex-1 touch-none pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        {body}
        {errorKey && (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">
            <p role="alert" className="max-w-md rounded-xl bg-red-600/90 px-3 py-2 text-center text-sm text-white">
              {tError(errorKey)}
            </p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
