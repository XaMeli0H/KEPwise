"use client";

// Просмотр файла на весь экран — телефон, планшет и старое приложение (спек 2026-11-28 § 6.4):
// как в Telegram, документ внутри KEPwise, а «Поделиться» — кнопкой, когда нужно. Портал в body,
// слой выше плашки скачивания и нижних листов. Сам ничего не грузит: загрузку, файл и ошибку
// приносит хост (file-viewer-host.tsx); ✕, Esc и свайп от края зовут onClose, а «назад» и
// история — дело хоста. Не вышло показать — текст и прежний путь кнопками, не пустой экран.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import { stopPageZoom } from "@/lib/viewer/page-zoom";
import type { ViewerState } from "@/lib/viewer/store";
import type { Box } from "@/lib/viewer/zoom";
import { Opening, PdfPane } from "./pdf-pane";
import { Actions, PILL, ROUND, ShareError, useEdgeSwipeBack, useShare } from "./viewer-parts";
import { ZoomPane } from "./zoom-pane";

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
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
  const failed = file !== null && (failedFile === file || (state.kind === "open" && state.viewer === null));
  const { busy, errorKey, share } = useShare(file);
  const swipe = useEdgeSwipeBack(onClose);

  const closeLatest = useRef(onClose);
  useEffect(() => {
    closeLatest.current = onClose;
  });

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
      onTouchStart={swipe.onTouchStart}
      onTouchEnd={swipe.onTouchEnd}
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
        <ShareError errorKey={errorKey} />
      </div>
    </div>,
    document.body,
  );
}
