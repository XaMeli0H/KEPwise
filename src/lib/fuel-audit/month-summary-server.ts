// src/lib/fuel-audit/month-summary-server.ts — серверная сборка входа итога месяца аудита
// топлива: читает данные и зовёт чистый расчёт (`month-summary-build.ts`).
//
// НЕ "use server": зовётся только из действий и страниц, уже прошедших гард права на топливо
// (`requireFuelEdit` у закрытия и сбора, `requireFuelRead` внутри `getAnalytics`).
// Служебный ключ здесь не используется: заправки, находки и журнал читаются под RLS сессии,
// строго по ГОЛОВЕ компании (`fuelOrgId`) — топливо общее на фирму, как у страницы месяца.
//
// Любой сбой чтения — исключение: итог по половине данных выглядел бы точным и лёг бы в
// журнал как замороженная правда.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { FuelAuditMonthEvent } from "@/types/database";
import { comparisonPeriod, getAnalytics, type Analytics } from "./analytics-query";
import { fuelOrgId } from "./fuel-org";
import { getFindings } from "./findings-query";
import { monthDate } from "./month-actions";
import type { MonthKey } from "./month";
import type { MonthView } from "./month-server";
import { buildMonthSummary, type AnalyticsForSummary } from "./month-summary-build";
import { previousMonths, snapshotState, type MonthSummarySnapshot, type SnapshotState } from "./month-summary";
import { resolvePeriod } from "./period";
import { findingOwners } from "./person-blocks";
import { getTransactions } from "./query";
import { vehiclePeriodDrivers } from "./vehicle-drivers-server";

/** Сколько предыдущих месяцев смотрит цепочка повторов. */
const CHAIN_MONTHS = 5;

type JournalRow = Pick<FuelAuditMonthEvent, "id" | "month" | "kind" | "actor_id" | "created_at" | "reason" | "details">;

/**
 * Состояние снимка у каждого из `months`: последнее из closed/reopened решает. Читает только
 * эти два вида событий нужных месяцев, а не весь журнал. Под RLS сессии, голова компании.
 * Каждый запрошенный месяц есть в ответе: без событий — `never_closed`. Ошибка чтения —
 * исключение: «снимка нет» по непрочитанному журналу оборвало бы цепочку повторов.
 */
export async function readSnapshotEvents(
  session: OrgSessionContext,
  months: readonly MonthKey[],
): Promise<Map<MonthKey, SnapshotState>> {
  const wanted = [...new Set(months)];
  const out = new Map<MonthKey, SnapshotState>();
  if (wanted.length === 0) return out;
  const supabase = await createClient();
  const head = fuelOrgId(session);
  const { data, error } = await readAll<JournalRow>((a, b) =>
    supabase.from("fuel_audit_month_events")
      .select("id, month, kind, actor_id, created_at, reason, details")
      .eq("organization_id", head)
      .in("month", wanted.map(monthDate))
      .in("kind", ["closed", "reopened"])
      .order("created_at").order("id").range(a, b)
      .overrideTypes<JournalRow[], { merge: false }>());
  if (error) throw new Error(`fuel-audit summary journal: ${error.message}`);
  const byMonth = new Map<MonthKey, JournalRow[]>();
  for (const row of data) {
    const key = String(row.month).slice(0, 7);
    const list = byMonth.get(key) ?? [];
    list.push(row);
    byMonth.set(key, list);
  }
  for (const m of wanted) out.set(m, snapshotState(byMonth.get(m) ?? []));
  return out;
}

/** Часть аналитики автопарка, нужная итогу: поля перечислены явно, лишнее в расчёт не идёт. */
function forSummary(a: Analytics): AnalyticsForSummary {
  return {
    product: a.product,
    medianConsumption: a.current.medianConsumption,
    vehicles: a.vehicles.map((v) => ({
      id: v.id, consumption: v.consumption, estimated: v.estimated, odoDoubt: v.odoDoubt,
      groupKey: v.groupKey, make: v.make, model: v.model, vehicleType: v.vehicleType, product: v.product,
    })),
  };
}

/**
 * Итог месяца по нынешнему состоянию. `view` — вид этого месяца из единого загрузчика
 * (`loadMonthViews`): он даёт находки месяца, срок возражения и счётчики данных.
 * Бросает при сбое любого чтения: неполный итог выглядел бы точным.
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function assembleMonthSummary(session: OrgSessionContext, view: MonthView): Promise<MonthSummarySnapshot> {
  const month = view.month;
  const tz = session.organization.timezone;
  const period = resolvePeriod("month", monthDate(month));
  const head = fuelOrgId(session);
  const prevMonths = previousMonths(month, CHAIN_MONTHS);

  // Первая волна: заправки и находки месяца (как на странице), аналитика парка с прошлым
  // периодом и снимки пяти предыдущих месяцев.
  const [txs, monthFindings, analytics, previousStates] = await Promise.all([
    getTransactions(head, period),
    getFindings(head, period),
    getAnalytics(session, tz, period, comparisonPeriod(period, "prev")),
    readSnapshotEvents(session, prevMonths),
  ]);

  // Находки месяца — ровно те, что считает загрузчик: пересечение с периодом даёт и соседние.
  const ofMonth = new Set(view.input.findings.map((f) => f.id));
  const findings = monthFindings.filter((f) => ofMonth.has(f.id));

  // Вторая волна — водители периода по машинам находок: от них зависит, чей блок у находки.
  // `strict`: сбой чтения роняет сборку, а не отдаёт блоки без водителей.
  const vehicleIds = [...new Set(findings.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id)))];
  const periodDrivers = await vehiclePeriodDrivers(session, vehicleIds, period, tz, undefined, { strict: true });

  const previous = new Map<MonthKey, MonthSummarySnapshot | null>(
    prevMonths.map((m) => {
      const state = previousStates.get(m);
      return [m, state?.state === "snapshot" ? state.summary : null];
    }),
  );

  return buildMonthSummary({
    month,
    findings,
    txs,
    owners: findingOwners(findings, txs, periodDrivers),
    previous,
    analytics: forSummary(analytics),
    view,
  });
}
