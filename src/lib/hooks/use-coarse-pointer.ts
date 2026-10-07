"use client";

// Сенсорный экран (телефон, планшет) — по `(pointer: coarse)`. Экран наклеек и лист печати
// в карточке вещи решают по нему, что главное: картинки для приложения Brother или PDF.
// На сервере и до гидратации — компьютер (false): разметка совпадает, порядок кнопок
// меняется уже после монтирования.
import { useSyncExternalStore } from "react";

const COARSE = "(pointer: coarse)";

function subscribe(onChange: () => void) {
  const mq = window.matchMedia?.(COARSE);
  mq?.addEventListener("change", onChange);
  return () => mq?.removeEventListener("change", onChange);
}
const snapshot = () => window.matchMedia?.(COARSE).matches ?? false;
const serverSnapshot = () => false;

export function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
