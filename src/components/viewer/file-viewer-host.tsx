"use client";

// Хост просмотра документа в оболочке (спек 2026-11-28 § 6.4). Пока состояние не closed —
// рисует FileViewer и держит одну запись истории на открытие: «назад» (кнопка Android, свайп
// от края в приложении, браузер) закрывает просмотр и отменяет запрос, а страница и адрес под
// ним те же. Клиентский, без запросов (правило layout); код просмотра и pdf.js за ним —
// отдельным куском, при первом открытии.

import { Component, lazy, Suspense, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LEDGER_STATE_KEY } from "@/components/layout/history-ledger";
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

/** Пока грузится кусок просмотра — тёмный экран на его месте. Пометка ожидания — для сторожа
 *  зависаний; «part», а не «page»: страницу под просмотром он не перезагрузит. */
function Pending() {
  return (
    <div aria-busy="true" data-kw-loading="part" className="fixed inset-0 z-[96] flex items-center justify-center bg-black/95">
      <span aria-hidden className="size-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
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

  return (
    <ViewerGuard>
      <Suspense fallback={<Pending />}>
        <LazyViewer state={state} onClose={() => leave(false)} onRefresh={() => leave(true)} />
      </Suspense>
    </ViewerGuard>
  );
}
