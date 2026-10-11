// src/lib/fuel-audit/month-reopen-server.ts — системное «месяц открыт снова» (спек § 3.7).
//
// Тонкая серверная часть: решения — в чистом `month-reopen.ts`, месяц читает единый загрузчик
// (`loadMonthViews`), событие пишет функция базы `fuel_month_reopen` (260) — под блокировкой
// месяца и только если последнее из closed/reopened — `closed`.
//
// КЛЮЧ СЛУЖЕБНЫЙ — ТА ЖЕ УЗОСТЬ, ЧТО У ПЕРЕСЧЁТА (findings-server.ts):
//   • звать ТОЛЬКО ПОСЛЕ гарда права на топливо и подтверждённой записи — сессии здесь нет;
//   • вход — id любой локации компании, к голове его приводит `fuelHeadOf`;
//   • пишется одно: событие `reopened` без автора, с кодом причины из `reopenReason`.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { fuelHeadOf } from "./fuel-org-server";
import { auditStartMonth, loadMonthViews } from "./month-server";
import type { MonthKey } from "./month";
import {
  closedMonthsOf, closedMonthsToSkip, halvesOfMonths, monthsOfHalves, reopenReason, type ReopenHint,
} from "./month-reopen";
import type { FuelAuditMonthEvent } from "@/types/database";

type JournalRow = Pick<FuelAuditMonthEvent, "month" | "kind" | "created_at">;

/**
 * Месяцы, закрытые сейчас, — одним лёгким чтением журнала головы (только closed/reopened).
 * `months` сужает окно; без него — весь журнал фирмы. Ошибка чтения — исключение: «закрытых
 * нет» по непрочитанному журналу значило бы пересчитать закрытый месяц по новым порогам.
 */
async function closedMonths(head: string, months?: readonly MonthKey[]): Promise<Set<MonthKey>> {
  const db = createAdminClient();
  const sorted = months ? [...months].sort() : null;
  const { data, error } = await readAll<JournalRow>((a, b) => {
    const q = db.from("fuel_audit_month_events").select("month, kind, created_at").eq("organization_id", head)
      .in("kind", ["closed", "reopened"]);
    return (sorted ? q.gte("month", `${sorted[0]}-01`).lte("month", `${sorted[sorted.length - 1]}-01`) : q)
      .order("created_at").order("id").range(a, b);
  });
  if (error) throw new Error(`fuel-audit month journal: ${error.message}`);
  return closedMonthsOf(data);
}

/**
 * Половины прохода без закрытых месяцев — для смены порогов и полного пересчёта (§ 3.7).
 * `scoped === null` — полный проход: все половины от начала аудита до текущего месяца в поясе
 * `tz`. Начала аудита нет (ни настройки, ни заправок) — `null`: закрывать там было нечего,
 * проход остаётся прежним. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function openHalves(anyOrgId: string, tz: string, scoped: readonly string[] | null): Promise<string[] | null> {
  const head = await fuelHeadOf(anyOrgId);
  let base = scoped;
  if (base === null) {
    const start = await auditStartMonth(head);
    if (!start) return null;
    base = halvesOfMonths(start, todayIn(tz).slice(0, 7));
  }
  if (base.length === 0) return [];
  return closedMonthsToSkip(base, await closedMonths(head, monthsOfHalves(base)));
}

/**
 * Закрытые месяцы, половины которых тронул пересчёт: у кого появились хвосты — тому событие
 * `reopened` с причиной. Возвращает, сколько месяцев открыто. Месяцев, закрытых сейчас, среди
 * половин нет — обходится одним лёгким чтением журнала, тяжёлый загрузчик не зовётся.
 *
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО. Отказ записи — исключение (после попытки по
 * всем месяцам): вызывающий кладёт его в лог и своё действие не отменяет; месяц и без события
 * показывается «открыт снова» (§ 3.4), следующий пересчёт допишет причину.
 */
export async function reopenClosedMonths(
  anyOrgId: string,
  tz: string,
  halves: readonly string[],
  hint: ReopenHint | null,
): Promise<number> {
  const months = monthsOfHalves(halves);
  if (months.length === 0) return 0;
  const head = await fuelHeadOf(anyOrgId);
  const closed = await closedMonths(head, months);
  const targets = months.filter((m) => closed.has(m));
  if (targets.length === 0) return 0;

  const db = createAdminClient();
  let reopened = 0;
  const failures: string[] = [];
  for (const view of await loadMonthViews(head, tz, targets)) {
    const reason = reopenReason(view, hint);
    if (!reason) continue;
    // p_org — голова компании, p_month — первое число месяца (260).
    const { data, error } = await db.rpc("fuel_month_reopen", {
      p_org: head, p_month: `${view.month}-01`, p_code: reason.code, p_details: reason.details,
    });
    if (error) failures.push(`${view.month}: ${error.message}`);
    // false — месяц успел открыть параллельный пересчёт: событие уже есть, второе не нужно.
    else if (data === true) reopened++;
  }
  if (failures.length > 0) throw new Error(`fuel-audit month reopen: ${failures.join("; ")}`);
  return reopened;
}
