export const AI_MONTHLY_LIMIT = 1500;
// Warn at 80% of the limit. Derived so the two stay in sync if the limit changes.
export const AI_WARN_THRESHOLD = Math.round(AI_MONTHLY_LIMIT * 0.8);

export type UsageStatus = "ok" | "warning" | "blocked";

export function usageStatus(count: number): UsageStatus {
  if (count >= AI_MONTHLY_LIMIT) return "blocked";
  if (count >= AI_WARN_THRESHOLD) return "warning";
  return "ok";
}

export function usagePercent(count: number): number {
  return Math.min(100, Math.round((count / AI_MONTHLY_LIMIT) * 100));
}
