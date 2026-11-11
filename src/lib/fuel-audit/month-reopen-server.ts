// src/lib/fuel-audit/month-reopen-server.ts — системное «месяц открыт снова» (спек § 3.7).
//
// Тонкая серверная часть: решения — в чистом `month-reopen.ts`, месяц читает единый загрузчик
// (`loadMonthViews`), событие пишет функция базы `fuel_month_reopen` (250) — под блокировкой
// месяца и только если последнее из closed/reopened — `closed`.
//
// КЛЮЧ СЛУЖЕБНЫЙ — ТА ЖЕ УЗОСТЬ, ЧТО У ПЕРЕСЧЁТА (findings-server.ts):
//   • звать ТОЛЬКО ПОСЛЕ гарда права на топливо и подтверждённой записи — сессии здесь нет;
//   • вход — id любой локации компании, к голове его приводит `fuelHeadOf`;
//   • пишется одно: событие `reopened` без автора, с кодом причины из `reopenReason`.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { fuelHeadOf } from "./fuel-org-server";
import { loadMonthViews } from "./month-server";
import type { MonthKey } from "./month";
import { closedMonthsOf, monthsOfHalves, reopenCalls, type JournalEvent, type ReopenHint } from "./month-reopen";

/**
 * Журнал месяцев фирмы в части closed/reopened — одно лёгкое чтение. `months` сужает окно; без
 * него — весь журнал. По нему решается, какие месяцы закрыты и какие заморожены
 * (`closedMonthsOf`, `frozenMonths`). Ошибка чтения — исключение: «закрытых нет» по
 * непрочитанному журналу значило бы пересчитать закрытый месяц по новым порогам.
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function readMonthJournal(anyOrgId: string, months?: readonly MonthKey[]): Promise<JournalEvent[]> {
  const head = await fuelHeadOf(anyOrgId);
  const db = createAdminClient();
  const sorted = months ? [...months].sort() : null;
  if (sorted && sorted.length === 0) return [];
  // Без окна — границы заведомо шире любых данных: запрос остаётся одной цепочкой с
  // `.range()`, которую видит сторож unbounded-select (журнал растёт 10 лет).
  const from = sorted ? `${sorted[0]}-01` : "1900-01-01";
  const to = sorted ? `${sorted[sorted.length - 1]}-01` : "9999-12-01";
  const { data, error } = await readAll<Omit<JournalEvent, "collected"> & { collected: unknown }>((a, b) =>
    db.from("fuel_audit_month_events").select("month, kind, created_at, collected:details->collected").eq("organization_id", head)
      .in("kind", ["closed", "reopened"]).gte("month", from).lte("month", to)
      .order("created_at").order("id").range(a, b));
  if (error) throw new Error(`fuel-audit month journal: ${error.message}`);
  // `details->collected` приходит как Json: в журнал берём только честное `true`.
  return data.map((e) => ({ ...e, collected: e.collected === true }));
}

/**
 * Закрытые месяцы, половины которых тронул пересчёт: у кого появились хвосты — тому событие
 * `reopened` с причиной. Возвращает, сколько месяцев открыто. Месяцев, закрытых сейчас, среди
 * половин нет — обходится одним лёгким чтением журнала, тяжёлый загрузчик не зовётся.
 * `journal` — журнал, уже прочитанный вызывающим в этом же проходе (весь, по голове): тогда
 * второго чтения нет. Он лишь отбирает месяцы; причину решает свежий `loadMonthViews`, а
 * «последнее событие — closed» под блокировкой перепроверяет сама функция базы.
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
  journal?: readonly JournalEvent[],
): Promise<number> {
  const months = monthsOfHalves(halves);
  if (months.length === 0) return 0;
  const head = await fuelHeadOf(anyOrgId);
  const closed = closedMonthsOf(journal ?? await readMonthJournal(head, months));
  const targets = months.filter((m) => closed.has(m));
  if (targets.length === 0) return 0;

  const db = createAdminClient();
  let reopened = 0;
  const failures: string[] = [];
  for (const call of reopenCalls(await loadMonthViews(head, tz, targets), hint)) {
    // p_org — голова компании, p_month — первое число месяца (250).
    const { data, error } = await db.rpc("fuel_month_reopen", {
      p_org: head, p_month: call.p_month, p_code: call.p_code, p_details: call.p_details,
    });
    if (error) failures.push(`${call.month}: ${error.message}`);
    // false — месяц успел открыть параллельный пересчёт: событие уже есть, второе не нужно.
    else if (data === true) reopened++;
  }
  if (failures.length > 0) throw new Error(`fuel-audit month reopen: ${failures.join("; ")}`);
  return reopened;
}
