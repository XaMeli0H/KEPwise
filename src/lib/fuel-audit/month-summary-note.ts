// Что сказать человеку после «Закрыть месяц» / «Собрать итог» (спек 2026-11-11). Чистое решение:
// компонент только показывает его. Письмо руководителю — побочное, его отказ человеку не
// показываем (причина в логе сервера), поэтому `mail` здесь не участвует.
import type { CloseResult } from "./month-actions";

export type CloseNotice = { kind: "error"; code: string } | { kind: "missing" } | { kind: "noteDropped" } | null;

export function closeResultNotice(r: CloseResult): CloseNotice {
  if (!r.ok) return { kind: "error", code: r.error ?? "error" };
  // Текст человека не записан — это важнее прочего: форма оставит его на месте.
  if (r.noteDropped) return { kind: "noteDropped" };
  if (r.summary === "missing") return { kind: "missing" };
  return null;
}
