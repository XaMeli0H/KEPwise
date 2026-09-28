"use client";

// Один на вкладку учёт «когда человек последний раз что-то делал» (правило
// простоя — `idle.ts`). Им пользуются «в сети» чата, «читает сейчас» и
// «прочитано»: одни слушатели вместо копии в каждом месте. Возврат во вкладку —
// тоже действие человека.
import { USER_INPUT_EVENTS, presenceIsActive } from "./idle";

let lastInputAt = typeof Date !== "undefined" ? Date.now() : 0;
let bound = false;
const resumeListeners = new Set<() => void>();

function notifyResume() {
  for (const l of resumeListeners) l();
}

/** Отметить ввод; если человек до этого простаивал — сообщить подписчикам. */
export function markUserInput() {
  const now = Date.now();
  const wasIdle = !presenceIsActive(lastInputAt, now);
  lastInputAt = now;
  if (wasIdle) notifyResume();
}

function bind() {
  if (bound || typeof document === "undefined") return;
  bound = true;
  for (const ev of USER_INPUT_EVENTS) {
    document.addEventListener(ev, markUserInput, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    lastInputAt = Date.now();
    notifyResume();
  });
}

/** Момент последнего ввода (мс). Первый вызов вешает слушатели. */
export function lastUserInputAt(): number {
  bind();
  return lastInputAt;
}

/** Человек здесь: вкладка видна и ввод был в последнее окно простоя. */
export function userIsActive(now = Date.now()): boolean {
  bind();
  return (
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    presenceIsActive(lastInputAt, now)
  );
}

/**
 * Человек вернулся: ввод после простоя или возврат во вкладку. Возвращает отписку.
 */
export function onUserResume(listener: () => void): () => void {
  bind();
  resumeListeners.add(listener);
  return () => {
    resumeListeners.delete(listener);
  };
}
