import type { ComplaintStatus } from "@/types/database";

export type ComplaintAction = "answered" | "close" | "reopen";

export function isClosed(s: ComplaintStatus): boolean {
  return s === "resolved" || s === "lost" || s === "no_consequence" || s === "archived";
}

export function allowedActions(s: ComplaintStatus): ComplaintAction[] {
  if (s === "open") return ["answered", "close"];
  if (s === "waiting_client") return ["close", "reopen"];
  return ["reopen"];
}

/** Желаемый статус от ассистента (ответ дан / закрыта с итогом / в работе). */
export type StatusTarget = "open" | "waiting_client" | "resolved" | "lost";
export const STATUS_TARGETS: readonly StatusTarget[] = ["open", "waiting_client", "resolved", "lost"];

export type StatusIntent =
  | { action: "answered" }
  | { action: "close"; resolution: "signature" | "lost" }
  | { action: "reopen" };

/**
 * Какое действие приведёт жалобу из `current` в `target`. null — перехода нет
 * (уже там или действие запрещено таблицей `allowedActions`).
 */
export function statusIntent(current: ComplaintStatus, target: StatusTarget): StatusIntent | null {
  const allowed = allowedActions(current);
  if (target === "waiting_client") return allowed.includes("answered") ? { action: "answered" } : null;
  if (target === "resolved" || target === "lost") {
    return allowed.includes("close")
      ? { action: "close", resolution: target === "resolved" ? "signature" : "lost" }
      : null;
  }
  return allowed.includes("reopen") ? { action: "reopen" } : null;
}
