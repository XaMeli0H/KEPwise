// Pure complaint helpers. No I/O; `now` is passed in (ISO) for testability.

export function isResolved(internalStatus: string): boolean {
  return internalStatus === "resolved";
}
