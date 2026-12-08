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
import { todayIn } from "@/lib/i18n/datetime";
import { readAll } from "@/lib/supabase/paged";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { FuelAuditMonthEvent } from "@/types/database";
import { comparisonPeriod, getAnalytics } from "./analytics-query";
import { fuelOrgId } from "./fuel-org";
import { a9JournalFor, a9KindOf, companyScope, type CompanyScope } from "./finding-details-server";
import { getFindings, getSubjectLabels, type FindingRow } from "./findings-query";
import { monthDate } from "./month-actions";
import type { MonthKey } from "./month";
import { loadMonthViews, type MonthView } from "./month-server";
import { analyticsForSummary, buildMonthSummary } from "./month-summary-build";
import { previousMonths, snapshotState, type MonthSummarySnapshot, type SnapshotState } from "./month-summary";
import {
  buildSummaryScreen, type PeopleDirectory, type SummaryScreenModel, type SummaryStamp,
} from "./month-summary-screen";
import { resolvePeriod } from "./period";
import { findingOwners } from "./person-blocks";
import { getTransactions } from "./query";
import { vehiclePeriodDrivers } from "./vehicle-drivers-server";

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
  // Серия повторов берётся из снимка одного предыдущего месяца.
  const prevMonths = previousMonths(month, 1);

  // Первая волна: заправки и находки месяца (как на странице), аналитика парка с прошлым
  // периодом и снимок предыдущего месяца.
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

  // Вид A9 строки — по тому же журналу, что у прохода аудита (№601, №602).
  const liveTxs = txs.filter((t) => !t.voided_at);
  const a9Kind = findings.some((f) => f.rule === "A9") ? a9KindOf(await a9JournalFor(await companyScope(session), liveTxs)) : null;
  const txById = new Map(liveTxs.map((t) => [t.id, t]));

  return buildMonthSummary({
    month,
    findings,
    txs,
    a9KindOf: a9Kind ? (r) => { const t = txById.get(r.id); return t ? a9Kind(t) : "real"; } : undefined,
    owners: findingOwners(findings, txs, periodDrivers),
    previous,
    analytics: analyticsForSummary(analytics),
    view,
  });
}

// ── Экран, письмо и PDF: один загрузчик ────────────────────────────────────────

/** Значений в одном `in(...)`: длинный список не влезает в адрес запроса. */
const IDS_PER_QUERY = 100;
/** Соседние месяцы в таблице «Месяцы рядом»: два перед этим. */
const NEIGHBOUR_MONTHS = 2;

function chunked<T>(list: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

/**
 * Справочник людей, машин и карт блоков итога — по id, на момент показа. Сотрудники читаются по
 * ВСЕМ локациям компании (служебный клиент `companyScope`, фильтр `organization_id` в каждом
 * запросе); госномера и номера карт — тем же чтением, что подписи страницы месяца
 * (`getSubjectLabels`: своя локация под RLS, остальные локации — функцией компании). Имена нигде
 * не сохраняются. Сбой чтения сотрудников и своей локации — исключение: «машина удалена» по
 * непрочитанному справочнику была бы неправдой. Исключение из правила — функция компании
 * (`fuel_company_labels`) внутри `getSubjectLabels`: её сбой там проглатывается, и номера машин и
 * карт других локаций просто не подставляются (блок покажет меньше номеров, а машина такой
 * локации — «удалена»). Поведение общее со страницей месяца; здесь его не меняем.
 * Списки id даёт вызывающий: блоки итога (`directoryIds`) или все замечания полного отчёта PDF.
 */
export async function loadDirectory(
  session: OrgSessionContext,
  scope: CompanyScope,
  ids: { employeeIds: readonly string[]; vehicleIds: readonly string[]; cardIds: readonly string[] },
): Promise<PeopleDirectory> {
  const employeeIds = [...new Set(ids.employeeIds)];
  const vehicleIds = [...new Set(ids.vehicleIds)];
  const cardIds = [...new Set(ids.cardIds)];

  const employees = new Map<string, { name: string; archived: boolean }>();
  const plates = new Map<string, string>();
  const cards = new Map<string, string>();

  const labelParts = Math.max(Math.ceil(vehicleIds.length / IDS_PER_QUERY), Math.ceil(cardIds.length / IDS_PER_QUERY));
  const vehicleChunks = chunked(vehicleIds, IDS_PER_QUERY);
  const cardChunks = chunked(cardIds, IDS_PER_QUERY);
  const [people, labels] = await Promise.all([
    Promise.all(chunked(employeeIds, IDS_PER_QUERY).map((part) =>
      scope.db.from("employees").select("id, full_name, archived_at")
        .in("organization_id", scope.orgIds).in("id", part).limit(IDS_PER_QUERY))),
    Promise.all(Array.from({ length: labelParts }, (_, i) =>
      getSubjectLabels(session.organization.id, vehicleChunks[i] ?? [], cardChunks[i] ?? []))),
  ]);
  for (const { data, error } of people) {
    if (error) throw new Error(`fuel-audit summary employees: ${error.message}`);
    for (const e of data ?? []) employees.set(e.id as string, { name: String(e.full_name ?? ""), archived: e.archived_at != null });
  }
  for (const part of labels) {
    for (const [id, v] of part.vehicles) plates.set(id, v.plate_number);
    for (const [id, c] of part.cards) cards.set(id, c.card_number);
  }
  return { employees, plates, cards };
}

/** id сотрудников, машин и карт блоков итога. */
function directoryIds(summary: MonthSummarySnapshot) {
  return {
    employeeIds: summary.people.filter((p) => p.kind === "person" && p.refId).map((p) => p.refId as string),
    // Блок карты или машины подписывается и по своему refId — когда списков id у него нет.
    vehicleIds: summary.people.flatMap((p) => (p.kind === "vehicle" && p.refId ? [p.refId, ...p.vehicleIds] : p.vehicleIds)),
    cardIds: summary.people.flatMap((p) => (p.kind === "card" && p.refId ? [p.refId, ...p.cardIds] : p.cardIds)),
  };
}

/**
 * Модель блока «Итог месяца» по снимку: экран, письмо и PDF строятся от неё. Читает волнами:
 * соседние месяцы (виды и снимки), справочник людей, находки месяца (комментарии и решения
 * на сейчас). `findings` — уже прочитанные находки месяца; без них читает сам.
 * Бросает при сбое любого чтения. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function loadSummaryScreen(
  session: OrgSessionContext,
  view: MonthView,
  source: { summary: MonthSummarySnapshot; stamp: SummaryStamp },
  /** Уже прочитанные (или читающиеся — промис) находки месяца: письмо делит одно чтение с полным отчётом. */
  findings?: readonly FindingRow[] | Promise<readonly FindingRow[]>,
  /** «Сегодня» для срока возражения; по умолчанию — сейчас в поясе фирмы (письмо передаёт день закрытия). */
  today?: string,
): Promise<SummaryScreenModel> {
  const month = view.month;
  const tz = session.organization.timezone;
  const prevMonths = previousMonths(month, NEIGHBOUR_MONTHS);
  const head = fuelOrgId(session);
  const scope = await companyScope(session);

  const [neighbourViews, neighbourStates, directory, monthFindings] = await Promise.all([
    loadMonthViews(session.organization.id, tz, prevMonths),
    readSnapshotEvents(session, prevMonths),
    loadDirectory(session, scope, directoryIds(source.summary)),
    findings ? Promise.resolve(findings) : getFindings(head, resolvePeriod("month", monthDate(month))),
  ]);

  // Находки месяца — ровно те, что считает загрузчик (пересечение с периодом даёт и соседние).
  const ofMonth = new Set(view.input.findings.map((f) => f.id));
  const current = monthFindings.filter((f) => ofMonth.has(f.id));
  const viewOf = new Map(neighbourViews.map((v) => [v.month, v]));

  return buildSummaryScreen({
    month,
    summary: source.summary,
    stamp: source.stamp,
    directory,
    currentFindings: current.map((f) => ({ id: f.id, rule: f.rule, status: f.status, resolved_gone: f.resolved_gone, comment: f.note })),
    neighbours: prevMonths.flatMap((m) => {
      const v = viewOf.get(m);
      return v ? [{ month: m, status: v.status, state: neighbourStates.get(m) ?? { state: "never_closed" as const } }] : [];
    }),
    companyWide: scope.orgIds.length > 1,
    today: today ?? todayIn(tz),
  });
}
