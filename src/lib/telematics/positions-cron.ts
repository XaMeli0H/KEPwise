// Правила журнала здоровья для минутного крона точек KEPgeo (аудит 27.09, L6).
// Чистые — проверяются тестом, а не ожиданием сбоя на проде.

/** Метка строки минутного крона в `health_samples.detail.job`. */
export const POSITIONS_CRON_JOB = "kepgeo-positions";
/** Не чаще одной строки сбоя за это время. */
export const POSITIONS_CRON_RECORD_EVERY_MS = 15 * 60_000;

/** Прогон считается сбоем: хоть одна фирма упала или не успела в бюджет. */
export function positionsCronFailed(result: { errors: number; skipped: number }): boolean {
  return result.errors > 0 || result.skipped > 0;
}
