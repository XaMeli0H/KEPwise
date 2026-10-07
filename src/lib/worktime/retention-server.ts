// src/lib/worktime/retention-server.ts — ночное удаление учёта рабочего времени
// по сроку хранения (2 года, спек § 7.5). Прицеп к `subscriptions-sweep`.
//
// Вся работа — в базе: `worktime_purge_expired(p_before)` (232, только служебный
// ключ) удаляет дни, месяцы сотрудников, месяцы фирмы и события журнала раньше
// p_before, не трогает ставки и настройки учёта и САМА пишет по одной строке
// `audit_log` на организацию (`worktime_purged`, со счётчиками) — в той же
// транзакции, что и удаление. Поэтому здесь аудит не дублируется: вторая строка
// была бы двойной записью об одном событии, а между двумя вызовами удаление
// могло бы остаться без следа.
//
// Сбой сообщается СЧЁТЧИКОМ `errors` (cronTrailersOk), иначе прогон горел бы
// зелёным, пока учёт копится дольше срока (случай 065 из AGENTS.md).
import { createAdminClient } from "@/lib/supabase/admin";
import { todayIn } from "@/lib/i18n/datetime";
import { purgeBefore } from "./retention";

export type WorktimeSweepResult = {
  /** Сколько организаций потеряли записи. */
  orgs: number;
  /** Сколько записей удалено всего (дни + месяцы сотрудников + месяцы + события). */
  deleted: number;
  /** Сбои: ошибка вызова или удаление без строки аудита. */
  errors: number;
};

type PurgeResult = {
  days?: number;
  employee_months?: number;
  months?: number;
  events?: number;
  organizations?: number;
  logged?: number;
};

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

/**
 * «Сегодня» — по Берлину: ночной обход идёт в 03:00 UTC, это то же число, что в
 * Берлине, но не UTC-срез `toISOString` (ловушка из AGENTS.md).
 */
export async function sweepWorktime(now: Date = new Date()): Promise<WorktimeSweepResult> {
  const db = createAdminClient();
  const out: WorktimeSweepResult = { orgs: 0, deleted: 0, errors: 0 };
  const before = purgeBefore(todayIn("Europe/Berlin", now));

  const { data, error } = await db.rpc("worktime_purge_expired", { p_before: before });
  if (error) {
    console.error("[worktime-retention] purge failed:", error.message);
    out.errors += 1;
    return out;
  }

  const r = (data ?? {}) as PurgeResult;
  out.orgs = num(r.organizations);
  out.deleted = num(r.days) + num(r.employee_months) + num(r.months) + num(r.events);
  // Функция пишет аудит в той же транзакции: число строк аудита обязано совпасть
  // с числом организаций. Расхождение — сбой, который надо видеть в «Здоровье».
  if (num(r.logged) !== out.orgs) {
    console.error("[worktime-retention] audit rows differ from organizations:", r);
    out.errors += 1;
  }
  return out;
}
