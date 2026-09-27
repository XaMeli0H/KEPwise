"use client";

// Обновить экран после записи — и дождаться, что обновление действительно легло.
//
// Зачем не просто `router.refresh()` (27.09, карточка сотрудника): в прод-сборке
// Next 16.2 (React 19.3 canary внутри) перерисовка большой страницы после
// действия иногда «повисает». Сервер отдаёт свежие данные, роутер их принимает,
// но React, отрисовывая новое дерево, приостанавливается на куске потока
// (обёртка метаданных), и сигнал «кусок пришёл» до него не доходит: переход
// остаётся приостановленным, пока на странице не случится ЛЮБОЕ другое
// обновление состояния. Человек видит старую карточку до перезагрузки — «Закрыть»
// и «Приложить» так и выглядели. В dev не воспроизводится (другие тайминги),
// на коротких страницах (список сотрудников) — тоже.
//
// Лечение — то самое «любое другое обновление»: пока наш переход с refresh не
// зафиксирован (isPending), раз в NUDGE_MS трогаем собственное состояние. Любое
// обновление снимает с корня отметку «приостановлено», и React заново пробует
// отрисовать переход; как только данные на месте — он фиксируется, isPending
// гаснет, подталкивание прекращается. Потолок — GIVE_UP_MS, чтобы на обрыве
// сети не крутить таймер вечно.
//
// `refresh(to)` сначала уводит на `to` (форма, открытая отдельным экраном,
// возвращает в карточку) — в том же переходе: пока он не зафиксирован, на
// экране остаётся форма, а с ней и этот хук, так что подталкивать есть кому.
import { useCallback, useEffect, useReducer, useTransition } from "react";
import { useRouter } from "next/navigation";

const NUDGE_MS = 400;
const GIVE_UP_MS = 15_000;

export function useSettledRefresh(): { refresh: (to?: string) => void; refreshing: boolean } {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, nudge] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!refreshing) return;
    const startedAt = Date.now();
    const id = setInterval(() => {
      if (Date.now() - startedAt > GIVE_UP_MS) clearInterval(id);
      else nudge();
    }, NUDGE_MS);
    return () => clearInterval(id);
  }, [refreshing]);

  const refresh = useCallback(
    (to?: string) =>
      start(() => {
        if (to) router.push(to);
        router.refresh();
      }),
    [router],
  );
  return { refresh, refreshing };
}
