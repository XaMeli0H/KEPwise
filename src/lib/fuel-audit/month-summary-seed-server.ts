// src/lib/fuel-audit/month-summary-seed-server.ts — итог месяца аудита топлива для ЗАСЕВА:
// демо (ночной сброс, кнопка платформы, `npm run qa:demo`) и учебный засев месяцев.
//
// Зачем отдельный вход: засев работает без сессии человека — служебный клиент приходит
// параметром, компанию засев создал сам. Сборка под сессией (`assembleMonthSummary`) читает
// через RLS человека и гард «Топливо»; здесь те же выборки, но «с клиентом»
// (`getTransactionsWith`, `getFindingsWith`, `getAnalyticsWith`, `vehiclePeriodDrivers` с готовой
// областью компании) и ТОТ ЖЕ чистый расчёт `buildMonthSummary`. Поэтому итог демо не
// расходится с соседними экранами («Аналитика», находки месяца).
//
// ГАРДА ЗДЕСЬ НЕТ, и он не нужен засеву. Звать ТОЛЬКО из засева со служебным клиентом и id
// головы компании, которую засев сам создал. Из действий и страниц — никогда: у них есть
// `assembleMonthSummary`.
//
// Снимок предыдущего месяца приходит параметром: засев идёт по месяцам по порядку и держит
// прошлый снимок в памяти — так «N-й месяц подряд» растёт от месяца к месяцу, как у фирмы,
// закрывавшей месяцы руками.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { comparisonPeriod, getAnalyticsWith } from "./analytics-query";
import type { CompanyPlace, CompanyScope } from "./finding-details-server";
import { getFindingsWith } from "./findings-query";
import { monthDate } from "./month-actions";
import { loadMonthViews, type MonthView } from "./month-server";
import { analyticsForSummary, buildMonthSummary } from "./month-summary-build";
import { parseSummary, previousMonths, type MonthSummarySnapshot } from "./month-summary";
import type { MonthKey } from "./month";
import { resolvePeriod } from "./period";
import { findingOwners } from "./person-blocks";
import { getTransactionsWith, type FuelDb } from "./query";
import { vehiclePeriodDrivers } from "./vehicle-drivers-server";

/** Компания засева: голова и её локации — граница всех чтений служебным клиентом. */
export type SeedSummaryCompany = {
  db: SupabaseClient;
  scope: CompanyScope;
  head: string;
  companyName: string;
  tz: string;
};

/**
 * Голова и её локации из `organizations` по id головы — тем же правилом, что у `companyScope`
 * (подпись головной — её `location_name`, локации — имя). Строка под чужим parent_id не попадёт.
 */
export async function seedSummaryCompany(db: SupabaseClient, head: string, tz: string): Promise<SeedSummaryCompany> {
  const { data, error } = await db.from("organizations").select("id, name, parent_id, location_name")
    .or(`id.eq.${head},parent_id.eq.${head}`).limit(100);
  if (error) throw new Error(`fuel-audit seed summary company: ${error.message}`);
  const rows = (data ?? []) as { id: string; name: string; parent_id: string | null; location_name: string | null }[];
  const places = new Map<string, CompanyPlace>();
  let companyName = "";
  for (const o of rows) {
    if (o.id !== head && o.parent_id !== head) continue;
    if (o.id === head) companyName = o.name;
    places.set(o.id, { id: o.id, name: o.parent_id === null ? (o.location_name ?? "") : o.name, isHead: o.parent_id === null });
  }
  if (!places.has(head)) throw new Error(`fuel-audit seed summary company: head ${head} not found`);
  return { db, scope: { db: db as CompanyScope["db"], orgIds: [...places.keys()], places }, head, companyName, tz };
}

/**
 * Снимок итога одного месяца без сессии. `view` — вид месяца из `loadMonthViews` (до записи
 * `closed`, как у `closeMonth`), `previous` — снимок предыдущего месяца или null.
 * Бросает при сбое любого чтения: засев ловит и пишет закрытие без итога.
 */
export async function assembleSeedMonthSummary(
  company: SeedSummaryCompany,
  view: MonthView,
  previous: MonthSummarySnapshot | null,
): Promise<MonthSummarySnapshot> {
  const { head, tz, scope } = company;
  const db = company.db as FuelDb;
  const month = view.month;
  const period = resolvePeriod("month", monthDate(month));
  const prevMonths = previousMonths(month, 1);

  const [txs, monthFindings, analytics] = await Promise.all([
    getTransactionsWith(db, head, period),
    getFindingsWith(db, head, period),
    getAnalyticsWith(
      { fuelDb: db, scope, here: head, head, companyName: company.companyName },
      tz, period, comparisonPeriod(period, "prev"),
    ),
  ]);

  // Находки месяца — ровно те, что считает загрузчик (как у `assembleMonthSummary`).
  const ofMonth = new Set(view.input.findings.map((f) => f.id));
  const findings = monthFindings.filter((f) => ofMonth.has(f.id));

  // Водители периода — готовой областью компании: сессия не нужна и не читается.
  const vehicleIds = [...new Set(findings.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id)))];
  const periodDrivers = await vehiclePeriodDrivers(null, vehicleIds, period, tz, scope, { strict: true });

  return buildMonthSummary({
    month,
    findings,
    txs,
    owners: findingOwners(findings, txs, periodDrivers),
    previous: new Map(prevMonths.map((m) => [m, previous?.month === m ? previous : null])),
    analytics: analyticsForSummary(analytics),
    view,
  });
}

/** Месяц засева перед закрытием: его вид (для полей закрытия) и итог — или null, не собрался. */
export type SeedClosing = { view: MonthView; summary: MonthSummarySnapshot | null };

/**
 * Виды и итоги месяцев, которые засев сейчас закроет, — по порядку, прошлый снимок в памяти
 * (серия «N-й месяц подряд» растёт). Читать ДО записи `closed`, как `closeMonth`, который
 * собирает итог до своего события. Сбой итога засев не роняет: месяц получает `summary: null`
 * (закрытие без итога, как у `closeMonth`), след — в логе. Месяца нет в ответе — не прочитался
 * его вид: засев закрывает его, как раньше, нулями.
 */
export async function seedMonthClosings(
  db: SupabaseClient,
  head: string,
  tz: string,
  months: readonly MonthKey[],
): Promise<Map<MonthKey, SeedClosing>> {
  const out = new Map<MonthKey, SeedClosing>();
  const sorted = [...new Set(months)].sort();
  if (sorted.length === 0) return out;
  let views: MonthView[];
  let company: SeedSummaryCompany;
  try {
    [views, company] = await Promise.all([loadMonthViews(head, tz, sorted), seedSummaryCompany(db, head, tz)]);
  } catch (e) {
    console.error("[fuel-audit] seed month summary: views", e instanceof Error ? e.message : e);
    return out;
  }
  const viewOf = new Map(views.map((v) => [v.month, v]));
  let previous: MonthSummarySnapshot | null = null;
  for (const month of sorted) {
    const view = viewOf.get(month);
    if (!view) continue;
    let summary: MonthSummarySnapshot | null = null;
    try {
      // Через разбор: в журнал ложится только то, что экран прочитает как итог.
      summary = parseSummary(await assembleSeedMonthSummary(company, view, previous));
      if (!summary) console.error("[fuel-audit] seed month summary: snapshot does not parse", month);
    } catch (e) {
      console.error("[fuel-audit] seed month summary", month, e instanceof Error ? e.message : e);
    }
    out.set(month, { view, summary });
    previous = summary;
  }
  return out;
}
