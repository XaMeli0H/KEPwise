"use client";

// Состояние встроенного просмотра документа. Плоские функции и подписчики — как в
// download/client.ts: хост читает через useSyncExternalStore, React здесь нет.
// Побеждает последнее нажатие: каждый begin получает свой seq и свой AbortController,
// а результат устаревшего запроса (showFile/showError со старым seq) отбрасывается.

import type { ViewerKind } from "./kind";

export type ViewerState =
  | { kind: "closed" }
  | { kind: "loading"; seq: number; name: string }
  /** `viewer: null` — файл пришёл, но показать его просмотр не может (тип не его или для
   *  «Поделиться» нужен свежий тап): текст «Не получилось показать» и кнопки «Поделиться»/«Скачать». */
  | { kind: "open"; seq: number; name: string; file: File; viewer: ViewerKind | null; page: number | null }
  | { kind: "error"; seq: number; name: string; key: string; refresh: boolean };

let state: ViewerState = { kind: "closed" };
let seqCounter = 0;
let current: { seq: number; controller: AbortController } | null = null;
let hosts = 0;
const listeners = new Set<() => void>();

function set(next: ViewerState) {
  state = next;
  for (const l of listeners) l();
}

export function subscribeViewer(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const getViewerState = (): ViewerState => state;

/** Без хоста показывать некому — null, и вызывающий идёт прежним путём. */
export function beginViewer(name: string): { seq: number; signal: AbortSignal } | null {
  if (hosts === 0) return null;
  current?.controller.abort();
  const seq = ++seqCounter;
  const controller = new AbortController();
  current = { seq, controller };
  set({ kind: "loading", seq, name });
  return { seq, signal: controller.signal };
}

export function showFile(seq: number, file: File, viewer: ViewerKind | null, page: number | null): boolean {
  if (current?.seq !== seq || state.kind === "closed") return false;
  set({ kind: "open", seq, name: state.name, file, viewer, page });
  return true;
}

/** Подпись «загрузки», когда имя стало известно позже нажатия (ссылку выдал сервер). */
export function renameViewer(seq: number, name: string): void {
  if (current?.seq !== seq || state.kind !== "loading" || state.name === name) return;
  set({ ...state, name });
}

export function showError(seq: number, key: string, refresh = false): boolean {
  if (current?.seq !== seq || state.kind === "closed") return false;
  set({ kind: "error", seq, name: state.name, key, refresh });
  return true;
}

/** Ушёл, пока файл грузился: запрос отменяем, чтобы он не всплыл поверх чужой страницы. */
export function cancelViewer(): void {
  current?.controller.abort();
  current = null;
  if (state.kind !== "closed") set({ kind: "closed" });
}

/** Просто закрыть (✕): запрос уже отработал, отменять нечего. С seq — только если он текущий. */
export function closeViewer(seq?: number): void {
  if (seq !== undefined && current?.seq !== seq) return;
  current = null;
  if (state.kind !== "closed") set({ kind: "closed" });
}

export function registerViewerHost(): () => void {
  hosts++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--hosts === 0) cancelViewer();
  };
}
