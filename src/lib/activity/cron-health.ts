// Здоровье ночного крона — чистая логика без базы, чтобы её можно было гонять
// тестом (находки ночного аудита 27.09, INFRA M2/M3).
//
// Прицепы крона сообщают о сбое тремя разными способами: ключом `error` (свой
// catch в роуте), массивом `errors` (хранилища, активность) и СЧЁТЧИКОМ
// `errors`/`failed`/`notReleased`/`skipped` (телематика, замер парка, сканы
// больничных, кадровый прицеп). Раньше роут смотрел только на ключ `error` —
// прогон горел зелёным, пока учёт стоял месяцами (случай 065 из AGENTS.md).

/** Числовые поля, ненулевое значение которых означает сбой прицепа. */
// `accessNotClosed` — уволенный ушёл в архив, а вход в фирму остался открытым (197).
const FAILURE_COUNTERS = ["errors", "failed", "notReleased", "skipped", "accessNotClosed"] as const;

/** Сообщает ли результат одного прицепа о сбое. `null`/`undefined` — прицеп не запускался. */
export function trailerFailed(result: unknown): boolean {
  if (result == null || typeof result !== "object") return false;
  const r = result as Record<string, unknown>;
  if ("error" in r) return true;
  for (const key of FAILURE_COUNTERS) {
    const v = r[key];
    if (Array.isArray(v) && v.length > 0) return true;
    if (typeof v === "number" && v > 0) return true;
  }
  return false;
}

/** Все прицепы прошли без сбоя. */
export function cronTrailersOk(trailers: Record<string, unknown>): boolean {
  return !Object.values(trailers).some(trailerFailed);
}

/** Прогон крона — раз в сутки; всё, что старше 26 часов, значит, что крон не дошёл. */
export const CRON_STALE_HOURS = 26;

/** Последний прогон протух: крон пропустил ночь или его убили до записи. */
export function isCronStale(createdAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!createdAt) return true;
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at)) return true;
  return now.getTime() - at > CRON_STALE_HOURS * 3_600_000;
}

/**
 * Метка ночного задания в `health_samples.detail.job` (196). Строки без `job` — тоже
 * ночные: до 0.46.0 других заданий в журнале не было. Минутный крон карты пишет свою
 * метку (`POSITIONS_CRON_JOB`), и его сбой больше не выдаёт себя за ночной прогон.
 */
export const NIGHTLY_CRON_JOB = "nightly";

/** Строка журнала относится к ночному заданию — то же правило, что в `health_summary` (196). */
export function isNightlyCronDetail(detail: Record<string, unknown> | null | undefined): boolean {
  const job = detail?.job;
  return job == null || job === NIGHTLY_CRON_JOB;
}
