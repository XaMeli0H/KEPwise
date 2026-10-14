import type { ComplaintStatus } from "@/types/database";

export type ComplaintAction = "answered" | "close" | "reopen";

export function isClosed(s: ComplaintStatus): boolean {
  return s === "resolved" || s === "lost" || s === "no_consequence" || s === "archived";
}

export function allowedActions(s: ComplaintStatus): ComplaintAction[] {
  if (s === "open") return ["answered", "close"];
  if (s === "waiting_gls") return ["close", "reopen"];
  return ["reopen"];
}
