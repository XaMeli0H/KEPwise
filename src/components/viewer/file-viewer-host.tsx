"use client";

// Хост просмотра документа в оболочке (спек 2026-11-28 § 6.4). Пока состояние не closed —
// рисует FileViewer и держит одну запись истории на открытие: «назад» (кнопка Android, свайп
// от края в приложении, браузер) закрывает просмотр и отменяет запрос, а страница и адрес под
// ним те же. Клиентский, без запросов (правило layout); код просмотра и pdf.js за ним —
// отдельным куском, при первом открытии.

import { Component, lazy, Suspense, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LEDGER_STATE_KEY } from "@/components/layout/history-ledger";
import { useI18n } from "@/lib/i18n/context";
import { cancelViewer, getViewerState, registerViewerHost, subscribeViewer, type ViewerState } from "@/lib/viewer/store";

const CLOSED: ViewerState = { kind: "closed" };
const closedOnServer = () => CLOSED;

const loadViewer = () => import("./file-viewer").then((m) => ({ default: m.FileViewer }));
let LazyViewer = lazy(loadViewer);

/** Кусок просмотра не загрузился (сеть) или экран упал: без этой границы отказ ушёл бы в
 *  границу корня и снял всю оболочку. Просмотр закрываем; React.lazy помнит отказ навсегда —
 *  следующему открытию свой lazy, кусок грузится заново. */
class ViewerGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    LazyViewer = lazy(loadViewer);
    cancelViewer();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Пока грузится кусок просмотра — тот же кадр, что у просмотра в «загрузке» (§ 6.4): имя, ✕ на
 *  том же месте и «Открываю…»; на ярлыке iPhone системного «назад» нет, выход — только ✕.
 *  Разметка повторяет шапку FileViewer: импорт из file-viewer.tsx втянул бы его в оболочку.
 *  Пометка ожидания — для сторожа зависаний; «part»: страницу под просмотром он не перезагрузит. */
function Pending({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-kw-loading="part"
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
          <span aria-hidden className="size-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          <p role="status">{t("viewerLoading")}</p>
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
        // Одна запись на открытие — по нажатию и тем же адресом: «назад» снимет её
        window.history.pushState({ kwViewer: next.seq }, "", window.location.href);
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
  // его popstate (иначе запись осталась бы лишним «назад» на месте); её нет сверху — закрываем сами
  const leave = (refresh: boolean) => {
    const e = entry.current;
    entry.current = null;
    if (e && onTop(e)) {
      afterPop.current = refresh ? () => router.refresh() : null;
      window.history.back();
      return;
    }
    cancelViewer();
    if (refresh) router.refresh();
  };

  const close = () => leave(false);
  // Заголовок — как у FileViewer: пришедший файл называет себя сам, иначе подпись нажатия
  const title = state.kind === "open" ? state.file.name : state.name;
  return (
    <ViewerGuard>
      <Suspense fallback={<Pending title={title} onClose={close} />}>
        <LazyViewer state={state} onClose={close} onRefresh={() => leave(true)} />
      </Suspense>
    </ViewerGuard>
  );
}
