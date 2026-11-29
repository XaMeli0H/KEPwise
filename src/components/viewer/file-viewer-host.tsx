"use client";

// Хост просмотра документа в оболочке (спек 2026-11-28 § 6.4). Пока состояние не closed —
// рисует FileViewer и держит одну запись истории на открытие: «назад» (кнопка Android, свайп
// от края в приложении, браузер) закрывает просмотр и отменяет запрос, а страница и адрес под
// ним те же. Клиентский, без запросов (правило layout); код просмотра и pdf.js за ним —
// отдельным куском, при первом открытии.

import { Component, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LEDGER_STATE_KEY } from "@/components/layout/history-ledger";
import { settledRefresh } from "@/components/layout/use-leave";
import { canSaveFile, canShareFile, saveFile, shareFile } from "@/lib/download/client";
import { useI18n } from "@/lib/i18n/context";
import { stopPageZoom } from "@/lib/viewer/page-zoom";
import { cancelViewer, getViewerState, registerViewerHost, subscribeViewer, type ViewerState } from "@/lib/viewer/store";

const CLOSED: ViewerState = { kind: "closed" };
const closedOnServer = () => CLOSED;

type Shown = Exclude<ViewerState, { kind: "closed" }>;

const PILL =
  "flex h-11 items-center gap-2 rounded-full bg-white/15 px-5 text-sm font-medium text-white hover:bg-white/25 disabled:opacity-60";

const loadViewer = () => import("./file-viewer").then((m) => ({ default: m.FileViewer }));
let LazyViewer = lazy(loadViewer);

/** Кусок просмотра не загрузился (сеть) или экран упал: без этой границы отказ ушёл бы в
 *  границу корня и снял всю оболочку. Вместо пустоты — кадр «Не получилось показать файл» с ✕
 *  (§ 2); React.lazy помнит отказ навсегда — следующему открытию свой lazy, кусок грузится заново. */
class ViewerGuard extends Component<{ children: ReactNode; failed: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    LazyViewer = lazy(loadViewer);
  }
  render() {
    return this.state.failed ? this.props.failed : this.props.children;
  }
}

/** «Поделиться» и «Скачать» кадра — каждая только там, где работает, как у FileViewer. Отказ
 *  «Поделиться» — словами в кадре; закрыли кадр, пока файл писался в кэш, — меню не открывается. */
function FrameActions({ file }: { file: File }) {
  const { t, tError } = useI18n();
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const share = async () => {
    if (sharing) return;
    setSharing(true);
    setError(null);
    try {
      await shareFile(file, () => mounted.current);
    } catch (e) {
      // Свой код словаря — его текст; сырой текст браузера или оболочки человеку ни к чему
      const code = e instanceof Error ? e.message : "";
      if (mounted.current) setError(code && t(code) !== code ? code : "dlErrBuild");
    } finally {
      if (mounted.current) setSharing(false);
    }
  };
  return (
    <>
      <div className="flex flex-wrap justify-center gap-3">
        {canShareFile(file) && (
          <button type="button" onClick={share} disabled={sharing} aria-busy={sharing} className={PILL}>
            {t("viewerShare")}
          </button>
        )}
        {canSaveFile() && (
          <button type="button" onClick={() => saveFile(file)} className={PILL}>
            {t("viewerDownload")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="max-w-md rounded-xl bg-red-600/90 px-3 py-2 text-center text-sm text-white">
          {tError(error)}
        </p>
      )}
    </>
  );
}

/** Кадр на месте просмотра, пока его код грузится или если не загрузился (§ 6.4): имя, ✕ на том
 *  же месте и то, что известно о файле: «Открываю…», причина отказа запроса (с «Обновить», если
 *  ссылка протухла) или — код просмотра не загрузился, а файл пришёл — «Не получилось показать
 *  файл» и прежний путь кнопками «Поделиться»/«Скачать», не пустой экран (§ 2). На ярлыке iPhone
 *  системного «назад» нет — выход ✕ и Esc. Разметка и поведение повторяют FileViewer: импорт из
 *  file-viewer.tsx втянул бы его в оболочку. Пометка ожидания — только пока код грузится, для
 *  сторожа зависаний; «part»: страницу под просмотром он не перезагрузит. */
function Frame({
  state,
  onClose,
  onRefresh,
  failed = false,
}: {
  state: Shown;
  onClose: () => void;
  onRefresh: () => void;
  failed?: boolean;
}) {
  const { t, tError } = useI18n();
  // Заголовок — как у FileViewer: пришедший файл называет себя сам, иначе подпись нажатия
  const title = state.kind === "open" ? state.file.name : state.name;
  const rootRef = useRef<HTMLDivElement>(null);
  const closeLatest = useRef(onClose);
  useEffect(() => {
    closeLatest.current = onClose;
  });

  useEffect(() => {
    // Фокус не берём, а уходя возвращаем тому, чем открыли: FileViewer запомнит его сам, а inert
    // иначе оставил бы фокус на body
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Страница под кадром недоступна ни Tab, ни диктору (как ModalInert, урок 11.10)
    const shell = document.querySelector<HTMLElement>(".app-root");
    const wasInert = shell?.hasAttribute("inert") ?? false;
    shell?.setAttribute("inert", "");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLatest.current();
    };
    window.addEventListener("keydown", onKey);
    // Щипок по кадру Safari отдал бы увеличению всей страницы — и ✕ уехал бы за край экрана;
    // уже увеличенную страницу жест не держит: её надо суметь вернуть к 1 (page-zoom.ts)
    const root = rootRef.current;
    root?.addEventListener("gesturestart", stopPageZoom, { passive: false });
    root?.addEventListener("gesturechange", stopPageZoom, { passive: false });
    return () => {
      root?.removeEventListener("gesturestart", stopPageZoom);
      root?.removeEventListener("gesturechange", stopPageZoom);
      window.removeEventListener("keydown", onKey);
      if (shell && !wasInert) shell.removeAttribute("inert");
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-kw-loading={failed ? undefined : "part"}
      className="fixed inset-0 z-[96] flex h-[100dvh] touch-none select-none flex-col bg-black/95 text-white"
    >
      <div className="flex shrink-0 items-center gap-2 pb-2 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h2 className="min-w-0 flex-1 truncate text-base font-medium">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("photoClose")}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
      <div className="relative min-h-0 flex-1 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        <div className="flex size-full flex-col items-center justify-center gap-4 px-6 pb-[env(safe-area-inset-bottom)] text-center">
          {state.kind === "error" ? (
            <>
              <p role="alert" className="max-w-md">
                {tError(state.key)}
              </p>
              {state.refresh && (
                <button type="button" onClick={onRefresh} className={PILL}>
                  {t("viewerRefresh")}
                </button>
              )}
            </>
          ) : failed && state.kind === "open" ? (
            <>
              <p role="alert" className="max-w-md">
                {t("viewerCantShow")}
              </p>
              <FrameActions key={state.seq} file={state.file} />
            </>
          ) : (
            <>
              <span aria-hidden className="size-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              <p role="status">{t("viewerLoading")}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Запись истории открытия: seq — метка `kwViewer`, key — ключ книги истории, если она стоит. */
type Entry = { seq: number; key: unknown };

const historyState = () => window.history.state as Record<string, unknown> | null;

/** Наша запись сверху? Ключ книги переживает router.refresh() (Next переписывает state
 *  записи без чужих меток), а чужая запись поверх получает свой. Без книги — по метке. */
function onTop(e: Entry): boolean {
  const s = historyState();
  return e.key !== undefined ? s?.[LEDGER_STATE_KEY] === e.key : s?.kwViewer === e.seq;
}

export function FileViewerHost() {
  const state = useSyncExternalStore(subscribeViewer, getViewerState, closedOnServer);
  const router = useRouter();
  const pathname = usePathname();
  const entry = useRef<Entry | null>(null);
  const afterPop = useRef<(() => void) | null>(null);
  const path = useRef(pathname);

  // Без зависимостей, router сюда не берём: его объект Next не обещает постоянным (useMemo по
  // bfcacheId сегмента), а перезапуск эффекта снял бы хост и закрыл открытый просмотр
  useEffect(() => {
    let prev = getViewerState();
    const unsubscribe = subscribeViewer(() => {
      const was = prev;
      const next = (prev = getViewerState());
      if (was.kind === "closed" && next.kind !== "closed") {
        // Одна запись на открытие, «назад» снимет её. Без адреса: браузер оставит текущий, а
        // Next (его обёртка pushState) не сочтёт запись переходом — с адресом он шлёт
        // ACTION_RESTORE и вытесняет незавершённое обновление или переход (как D1 у bulk-select)
        window.history.pushState({ kwViewer: next.seq }, "");
        entry.current = { seq: next.seq, key: historyState()?.[LEDGER_STATE_KEY] };
      } else if (next.kind === "closed" && entry.current) {
        // Закрыли кодом (файл ушёл в системный просмотр или «Поделиться»): своя запись
        // сверху — снимаем; её popstate придёт при закрытом просмотре и ничего не сделает
        const e = entry.current;
        entry.current = null;
        if (onTop(e)) window.history.back();
      }
    });
    const onPop = () => {
      entry.current = null;
      if (getViewerState().kind !== "closed") cancelViewer();
      const after = afterPop.current;
      afterPop.current = null;
      // Обновляем, когда Next уже применил «назад»: переход по истории в его очереди вытесняет
      // незавершённое действие (pending.discarded), и обновление, начатое раньше, могло пропасть
      if (after) setTimeout(after, 0);
    };
    window.addEventListener("popstate", onPop);
    const unregister = registerViewerHost();
    return () => {
      window.removeEventListener("popstate", onPop);
      // Уход хоста (выход на /login) историю не трогает — только отменяет запрос
      unsubscribe();
      unregister();
    };
  }, []);

  useEffect(() => {
    if (path.current === pathname) return;
    path.current = pathname;
    // Другая страница: переход уже сдвинул историю — запись не трогаем, запрос отменяем
    entry.current = null;
    if (getViewerState().kind !== "closed") cancelViewer();
  }, [pathname]);

  if (state.kind === "closed") return null;

  // ✕, Esc, свайп от края и «Обновить» — через историю: своя запись сверху — шаг назад, закроет
  // его popstate (иначе запись осталась бы лишним «назад» на месте); её нет сверху — закрываем сами.
  // Обновление — устойчивое, через оболочку (settledRefresh): голый router.refresh() после шага по
  // истории на большой карточке сотрудника в прод-сборке повисал до первого клика (27.09)
  const leave = (refresh: boolean) => {
    const e = entry.current;
    entry.current = null;
    if (e && onTop(e)) {
      afterPop.current = refresh ? () => settledRefresh(router) : null;
      window.history.back();
      return;
    }
    cancelViewer();
    if (refresh) settledRefresh(router);
  };

  const close = () => leave(false);
  const refresh = () => leave(true);
  return (
    <ViewerGuard failed={<Frame state={state} onClose={close} onRefresh={refresh} failed />}>
      <Suspense fallback={<Frame state={state} onClose={close} onRefresh={refresh} />}>
        <LazyViewer state={state} onClose={close} onRefresh={refresh} />
      </Suspense>
    </ViewerGuard>
  );
}
