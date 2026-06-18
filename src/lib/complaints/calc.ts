// Pure complaint helpers. No I/O; `now` is passed in (ISO) for testability.

export function isResolved(internalStatus: string): boolean {
  return internalStatus === "resolved";
}

/** Whole days between two ISO timestamps (now - from). */
export function daysSince(fromIso: string, nowIso: string): number {
  const from = new Date(fromIso).getTime();
  const now = new Date(nowIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(now)) return 0;
  return Math.floor((now - from) / 86_400_000);
}

/** Open complaint with no update for more than `days` days → overdue (⚠). */
export function isOverdue(
  updatedAtIso: string,
  nowIso: string,
  resolved: boolean,
  days = 3,
): boolean {
  if (resolved) return false;
  return daysSince(updatedAtIso, nowIso) > days;
}
