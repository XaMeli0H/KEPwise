// Месячная квота ИИ-вызовов. Лимит per-org (organizations.ai_monthly_limit),
// здесь только дефолт и чистая математика статуса.
export const AI_MONTHLY_LIMIT_DEFAULT = 1500;
// Предупреждение с 80% лимита.
export const AI_WARN_RATIO = 0.8;

export type UsageStatus = "ok" | "warning" | "blocked";

export function usageStatus(
  count: number,
  limit: number = AI_MONTHLY_LIMIT_DEFAULT,
): UsageStatus {
  if (limit <= 0) return "blocked"; // 0 = ИИ выключен для организации
  if (count >= limit) return "blocked";
  if (count >= Math.ceil(limit * AI_WARN_RATIO)) return "warning";
  return "ok";
}

export function usagePercent(
  count: number,
  limit: number = AI_MONTHLY_LIMIT_DEFAULT,
): number {
  if (limit <= 0) return 100;
  return Math.min(100, Math.round((count / limit) * 100));
}
