// Месячные квоты ИИ: вызовы (organizations.ai_monthly_limit) и токены
// (organizations.ai_token_limit). Здесь только дефолты и чистая математика.
export const AI_MONTHLY_LIMIT_DEFAULT = 1500;
export const AI_TOKEN_LIMIT_DEFAULT = 5_000_000;
// Предупреждение с 80% лимита.
export const AI_WARN_RATIO = 0.8;

export type UsageStatus = "ok" | "warning" | "blocked";

const ORDER: Record<UsageStatus, number> = { ok: 0, warning: 1, blocked: 2 };

/** Худший из статусов (для комбинирования лимитов вызовов и токенов). */
export function worstStatus(...statuses: UsageStatus[]): UsageStatus {
  return statuses.reduce((a, b) => (ORDER[b] > ORDER[a] ? b : a), "ok");
}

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
