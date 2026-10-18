"use client";

// Книга истории вкладки в браузере: обёртки pushState/replaceState ставят каждой
// записи ключ в `history.state.__kw` и ведут список «ключ → адрес» в sessionStorage.
// Нужна там, где нет Navigation API (WebKit до iOS 26.2 — Safari и нативная оболочка
// на iPhone клиентов): `useLeave` читает её через `readLedger`, когда
// `navigation.entries()` недоступен. Чистая логика и причина — src/lib/layout/history-ledger.ts.
//
// Next сам оборачивает pushState/replaceState (внешние вызовы он проводит через роутер)
// и свои переходы делает теми же глобальными функциями, так что любая запись истории
// проходит через эту обёртку — кто бы ни был снаружи. Ключ дописывается в state до
// вызова: Next свои ключи (`__NA`, дерево) в новой записи ставит сам, а чужие при
// переходах стирает, поэтому хранить ключ «рядом» и надеяться, что он уцелеет, нельзя.
import { useEffect } from "react";
import {
  EMPTY_LEDGER,
  ledgerPush,
  ledgerReplace,
  ledgerStart,
  ledgerTraverse,
  ledgerView,
  parseLedger,
  serializeLedger,
  type Ledger,
} from "@/lib/layout/history-ledger";

/** Ключ записи в `history.state`. */
export const LEDGER_STATE_KEY = "__kw";
/** Книга в sessionStorage вкладки. */
export const LEDGER_STORAGE_KEY = "kw-history";

let ledger: Ledger = EMPTY_LEDGER;
let currentKey: string | null = null;
let uninstall: (() => void) | null = null;

function freshKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function stateKey(state: unknown): string | null {
  const k = (state as { [LEDGER_STATE_KEY]?: unknown } | null)?.[LEDGER_STATE_KEY];
  return typeof k === "string" ? k : null;
}

/** State с нашим ключом. Не объект (строка, число) — оставляем как есть: чужой смысл не трогаем. */
function withKey(data: unknown, key: string): unknown {
  if (data === null || data === undefined) return { [LEDGER_STATE_KEY]: key };
  if (typeof data !== "object") return data;
  return { ...(data as object), [LEDGER_STATE_KEY]: key };
}

function load(): Ledger {
  try {
    return parseLedger(window.sessionStorage.getItem(LEDGER_STORAGE_KEY));
  } catch {
    return EMPTY_LEDGER;
  }
}

function save() {
  try {
    window.sessionStorage.setItem(LEDGER_STORAGE_KEY, serializeLedger(ledger));
  } catch {
    // Приватный режим без хранилища: книга живёт в памяти до перезагрузки.
  }
}

/** Что отдаём `useLeave`: адреса до текущей записи и её индекс; книги нет — null. */
export function readLedger(): { entries: string[]; index: number } | null {
  if (!uninstall) return null;
  return ledgerView(ledger, window.history.length);
}

/** Поставить обёртки и начать книгу. Повторный вызов ничего не делает. */
export function installHistoryLedger(): void {
  if (uninstall || typeof window === "undefined") return;
  const h = window.history;
  const push = h.pushState;
  const replace = h.replaceState;

  // Дописать ключ в state текущей записи без смены адреса. Объект без ключа Next (`__NA`)
  // он сам при переходе на эту запись перезагрузит — такой не трогаем.
  const stamp = (key: string) => {
    const state = h.state;
    if (state === null || typeof state !== "object" || stateKey(state) === key) return;
    replace.call(h, withKey(state, key), "");
  };

  ledger = load();
  const started = ledgerStart(ledger, stateKey(h.state), window.location.href, freshKey());
  ledger = started.ledger;
  currentKey = started.key;
  stamp(currentKey);
  save();

  const pushState: History["pushState"] = function (this: History, data, unused, url) {
    const key = freshKey();
    push.call(h, withKey(data, key), unused, url);
    currentKey = key;
    ledger = ledgerPush(ledger, key, window.location.href);
    save();
  };
  const replaceState: History["replaceState"] = function (this: History, data, unused, url) {
    const key = currentKey ?? freshKey();
    replace.call(h, withKey(data, key), unused, url);
    currentKey = key;
    ledger = ledgerReplace(ledger, key, window.location.href);
    save();
  };
  const onPop = (e: PopStateEvent) => {
    const res = ledgerTraverse(ledger, stateKey(e.state), window.location.href, freshKey());
    ledger = res.ledger;
    currentKey = res.key;
    stamp(res.key);
    save();
  };

  h.pushState = pushState;
  h.replaceState = replaceState;
  // Раньше слушателей `useLeave` (они встают в момент выхода): к их вызову книга уже на новой записи.
  window.addEventListener("popstate", onPop);
  uninstall = () => {
    if (h.pushState === pushState) h.pushState = push;
    if (h.replaceState === replaceState) h.replaceState = replace;
    window.removeEventListener("popstate", onPop);
    ledger = EMPTY_LEDGER;
    currentKey = null;
    uninstall = null;
  };
}

/** Снять обёртки и забыть книгу — для тестов. */
export function uninstallHistoryLedger(): void {
  uninstall?.();
}

/** Ставится в корневой layout: книгу ведём на всех страницах, включая /login — чтобы
 *  «назад» с карточки, открытой по ссылке из письма, видел под собой экран входа. */
export function HistoryLedger() {
  useEffect(() => {
    installHistoryLedger();
  }, []);
  return null;
}
