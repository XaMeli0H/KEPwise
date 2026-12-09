// Экран месяца аудита топлива (спек 2026-10-11, § 4.3): шапка «осталось N» и четыре шага
// сверху вниз — счета Hoyer, привязка, пробег, находки; внизу «Закрыть месяц» и журнал.
// Здесь человек и делает аудит: он всегда видит, что осталось и как это закончить.
//
// ЭКРАН НИЧЕГО НЕ ПИШЕТ. Счётчик и статус считает единый загрузчик месяца
// (`loadMonthViews`) — тот же, что у списка месяцев и у `closeMonth`, поэтому «осталось 3»
// здесь и отказ «месяц не готов» на сервере не расходятся. Загрузчик читает служебным
// ключом, поэтому гард права на топливо стоит ПЕРВОЙ строкой, до любого чтения.
//
// КНОПКА, КОТОРАЯ ОТКАЖЕТ, НЕ РИСУЕТСЯ. Что человеку доступно, решается здесь, по сессии и
// по тем же чистым правилам, что на сервере (`markGate`, `odometerGate`,
// `monthWorkable`): только чтение, подписка в режиме чтения, «Все локации», месяц до начала
// аудита, идущий месяц, закрытый месяц. Вместо кнопок — строка с причиной.
//
// Чтения — двумя волнами: вторая зависит только от списка находок и машин первой.
import { cardReadOrgIds } from "@/lib/cards/scope-server";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import {
  canEditModule, canWrite, getSessionContext, hasModuleAccess, isAdmin, moduleEditRightIgnoringScope,
} from "@/lib/auth/session";
import { canEditFlexNorm } from "@/lib/tours/flex-norm-rights";
import { flexNormLink, type FlexNormLink } from "@/lib/tours/flex-norm-link";
import { isPickScope } from "@/lib/auth/scope";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { activeMarks, eventActorName, lateSoftCutoff, monthHalves, monthSummary, type HalfState } from "@/lib/fuel-audit/month";
import { halfInvoiceTotal, halfInvoices, halfRows, docHalves } from "@/lib/fuel-audit/month-assemble";
import { canVoidSource } from "@/lib/fuel-audit/odometer-journal";
import { markGate, monthWorkable, odometerGate, parseMonthKey } from "@/lib/fuel-audit/month-actions";
import { actorNames, loadMonthViews } from "@/lib/fuel-audit/month-server";
import { accessNoteKey, closeHint, kmNoteKey, markNoteKey, monthProgress } from "@/lib/fuel-audit/month-screen";
import { monthLabel, reopenReasonText, statusLabelKey } from "@/lib/fuel-audit/month-text";
import { resolvePeriod } from "@/lib/fuel-audit/period";
import { getTransactions, type InvoiceRow } from "@/lib/fuel-audit/query";
import {
  getFindings, getSubjectLabels, sortForMonth, splitForMonth, type SubjectLabels,
} from "@/lib/fuel-audit/findings-query";
import {
  companyScope, companySubjectPlaces, loadAuditBatches, requireFuelRead, type CompanyScope,
} from "@/lib/fuel-audit/finding-details-server";
import { vehiclePeriodDrivers } from "@/lib/fuel-audit/vehicle-drivers-server";
import { findingOwners } from "@/lib/fuel-audit/person-blocks";
import { explainDiff } from "@/lib/fuel-audit/explain-diff";
import { reconcile, summarize } from "@/lib/fuel-audit/totals";
import { UNASSIGNED_BLOCK_SHARE } from "@/lib/fuel-audit/readiness";
import { isAuditedProduct, needsBinding } from "@/lib/fuel-audit/audited";
import { isUuid } from "@/lib/fuel-audit/validate";
import { vehicleHref } from "@/lib/fuel/vehicle-link";
import { withOdometerTraces, type OdometerJournalEntry } from "@/lib/inspection/odometer";
import type { FuelAuditMonthEvent } from "@/types/database";
import { ScrollKeeper } from "@/components/layout/scroll-keeper";
import { DetailsKeeper } from "@/components/layout/details-keeper";
import { HashOpener } from "@/components/layout/hash-opener";
import { AuditMenu } from "@/components/fuel-audit/audit-menu";
import type { FindingListShared } from "@/components/fuel-audit/finding-list";
import { StepInvoices, type HalfView } from "@/components/fuel-audit/month/step-invoices";
import { StepBinding } from "@/components/fuel-audit/month/step-binding";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { StepOdometer, type OdoJournal, type OdoVehicle } from "@/components/fuel-audit/month/step-odometer";
import { StepFindings } from "@/components/fuel-audit/month/step-findings";
import { MonthFooter } from "@/components/fuel-audit/month/month-footer";
import { MonthJournal } from "@/components/fuel-audit/month/month-journal";
import { MonthSummarySection } from "@/components/fuel-audit/month/month-summary-section";
import { DroppedNoteNotice } from "@/components/fuel-audit/month/dropped-note-notice";
import { SummarySkeleton } from "@/components/fuel-audit/month/month-summary";
import { DownloadLink } from "@/components/download/download-link";
import { AppIcon } from "@/components/ui/app-icon";
import { isDemoSession } from "@/lib/demo/guard";
import { snapshotState } from "@/lib/fuel-audit/month-summary";
import { summaryPdfHref, summarySectionKind } from "@/lib/fuel-audit/month-summary-screen";

// Повторная отправка письма с итогом (`resendMonthSummaryMail`) собирает полный PDF и ждёт почту до
// 30 с — дольше обычного лимита функции. `maxDuration` страницы действует и на её server actions
// (см. settings/telematics/page.tsx), иначе Vercel оборвал бы действие посреди рассылки.
export const maxDuration = 60;

/** Значений в одном `in(...)`: длинный список не влезает в адрес запроса. */
const IDS_PER_QUERY = 50;


type LastReading = { at: string; km: number | null; source: string | null };

/** Сколько ручных показаний показывает «Журнал пробега» машины. */
const JOURNAL_LIMIT = 15;

function chunked<T>(list: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

/**
 * Подписи машин и карт пачками: у большого парка список id в одном `in(...)` не влезает в
 * адрес запроса. Пачки идут одной волной и складываются в одну карту.
 */
async function subjectLabels(orgId: string, vehicleIds: readonly string[], cardIds: readonly string[]): Promise<SubjectLabels> {
  const vehicles = chunked([...new Set(vehicleIds)], IDS_PER_QUERY);
  const cards = chunked([...new Set(cardIds)], IDS_PER_QUERY);
  const parts = await Promise.all(
    Array.from({ length: Math.max(vehicles.length, cards.length) }, (_, i) => getSubjectLabels(orgId, vehicles[i] ?? [], cards[i] ?? [])),
  );
  const out: SubjectLabels = { vehicles: new Map(), cards: new Map() };
  for (const part of parts) {
    for (const [id, v] of part.vehicles) out.vehicles.set(id, v);
    for (const [id, c] of part.cards) out.cards.set(id, c);
  }
  return out;
}

/**
 * Последнее неаннулированное показание машин месяца — «откуда пробег» в шаге 3. Момент
 * последнего показания отдаёт та же функция базы, что у загрузчика месяца (один вызов на все
 * машины, по индексу); само показание дочитывается по точному моменту — строк столько же,
 * сколько машин, а не вся история журнала. Служебный клиент `companyScope`: показания машины
 * депо лежат в журнале депо, и граница — локации компании этой сессии.
 *
 * Это ПОДПИСЬ, а не счётчик: «есть ли показание» решает загрузчик месяца. Поэтому сбой чтения
 * экран не роняет — строка машины остаётся с одной датой (её знает загрузчик), сбой — в логе.
 */
async function lastReadings(scope: CompanyScope, vehicleIds: readonly string[]): Promise<Map<string, LastReading>> {
  const out = new Map<string, LastReading>();
  if (vehicleIds.length === 0) return out;
  try {
    const tail = await scope.db.rpc("fuel_month_odometer_tail", { p_org_ids: scope.orgIds, p_vehicle_ids: [...vehicleIds] });
    if (tail.error) {
      console.error("[fuel-month] last readings tail:", tail.error.message);
      return out;
    }
    const rows = ((tail.data ?? []) as { vehicle_id: string; last_at: string }[]).filter((r) => typeof r.last_at === "string");
    for (const r of rows) out.set(r.vehicle_id, { at: r.last_at, km: null, source: null });
    const pages = await Promise.all(
      chunked(rows, IDS_PER_QUERY).map((part) =>
        scope.db.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at, source")
          .in("organization_id", scope.orgIds).in("vehicle_id", part.map((r) => r.vehicle_id))
          .in("recorded_at", part.map((r) => r.last_at)).is("voided_at", null)
          .order("recorded_at", { ascending: false }).order("id").limit(1000)),
    );
    for (const { data, error } of pages) {
      if (error) {
        console.error("[fuel-month] last readings:", error.message);
        continue;
      }
      for (const e of data ?? []) {
        const known = out.get(e.vehicle_id as string);
        if (known && known.km === null && Date.parse(e.recorded_at as string) === Date.parse(known.at)) {
          out.set(e.vehicle_id as string, { at: known.at, km: Number(e.odometer), source: String(e.source) });
        }
      }
    }
  } catch (e) {
    console.error("[fuel-month] last readings:", e);
  }
  return out;
}

/**
 * «Журнал пробега» одной машины шага 3 — только той, что раскрыта (параметр адреса), а не
 * всех сразу: ручные показания (то, что вообще можно аннулировать) вместе с уже
 * аннулированными — человек должен видеть, что его отмена легла. По всем локациям компании
 * служебным клиентом `companyScope`: журнал машины, переехавшей между депо, лежит в обеих.
 * Имена авторов — только членов команды компании (`actorNames`).
 */
async function vehicleJournal(
  scope: CompanyScope, anyOrgId: string, vehicleId: string, org: { id: string; parent_id?: string | null },
): Promise<OdometerJournalEntry[]> {
  const { data, error } = await scope.db.from("vehicle_odometer_entries")
    .select("id, odometer, recorded_at, recorded_by, source, voided_at, void_reason")
    .in("organization_id", scope.orgIds).eq("vehicle_id", vehicleId).in("source", ["manual", "monthly_round"])
    .order("recorded_at", { ascending: false }).order("id", { ascending: false }).limit(JOURNAL_LIMIT);
  if (error) throw new Error(`fuel month journal: ${error.message}`);
  const rows = (data ?? []) as {
    id: string; odometer: number | string; recorded_at: string; recorded_by: string | null;
    source: string; voided_at: string | null; void_reason: string | null;
  }[];
  const authors = await actorNames(anyOrgId, rows.map((r) => r.recorded_by).filter((id): id is string => Boolean(id)));
  const entries = rows.map((r) => ({
    id: r.id,
    odometer: Number(r.odometer),
    recordedAt: r.recorded_at,
    source: r.source,
    voidedAt: r.voided_at,
    voidReason: r.void_reason ?? "",
    authorName: r.recorded_by ? (authors.get(r.recorded_by) ?? null) : null,
    recordedBy: r.recorded_by,
    canVoid: canVoidSource(r.source) && !r.voided_at,
  }));
  // След источника (с трекера / вручную) — подпись у строки журнала; нет следа — нет подписи.
  return withOdometerTraces(org, vehicleId, entries);
}

/**
 * Показание трекера для машин, которым шаг 3 просит пробег — ради кнопки «Подставить N км».
 * Решение (fill / jump / skip) зависит от счётчика машины, поэтому сначала читаем
 * `current_odometer` (служебный клиент `companyScope`, границы — локации компании), затем
 * снимок трекера. Сбой чтения кнопку убирает, экран не роняет.
 */
async function trackerPrefills(
  scope: CompanyScope,
  org: { id: string; parent_id?: string | null },
  vehicleIds: readonly string[],
): Promise<{ prefills: Record<string, OdometerPrefill>; current: Map<string, number> }> {
  const current = new Map<string, number>();
  if (vehicleIds.length === 0) return { prefills: {}, current };
  try {
    const pages = await Promise.all(
      chunked([...vehicleIds], IDS_PER_QUERY).map((part) =>
        scope.db.from("vehicles").select("id, current_odometer").in("organization_id", scope.orgIds).in("id", part)),
    );
    for (const { data, error } of pages) {
      if (error) throw new Error(error.message);
      for (const r of data ?? []) current.set(r.id as string, Number(r.current_odometer ?? 0));
    }
    const prefills = await loadOdometerPrefills(org, [...current].map(([id, currentOdometer]) => ({ id, currentOdometer })));
    return { prefills, current };
  } catch (e) {
    console.error("[fuel-month] tracker prefills:", e);
    return { prefills: {}, current };
  }
}

export default async function FuelAuditMonthPage({
  params,
  searchParams,
}: {
  params: Promise<{ month: string }>;
  searchParams: Promise<{ journal?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const [{ month: rawMonth }, sp] = await Promise.all([params, searchParams]);
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  // Локация, где человек сейчас: ссылки и аннулирование пробега — только в её объекты. Не
  // путать с владельцем данных топлива (`fuelOrgId`) — тот общий на фирму.
  const here = orgId;
  // Адрес собирают и руками: «2026-13», дата целиком и месяц из будущего — «не найдено».
  const month = parseMonthKey(rawMonth);
  if (!month || month > todayIn(tz).slice(0, 7)) notFound();

  const period = resolvePeriod("month", `${month}-01`);
  const head = fuelOrgId(session);
  const supabase = await createClient();

  // Первая волна: месяц из единого загрузчика и строки шагов. Заправки, находки и счета —
  // общие на фирму (голова компании), под RLS сессии.
  const [views, txs, monthFindings, invoicesRes, docsRes, scope] = await Promise.all([
    loadMonthViews(orgId, tz, [month]),
    getTransactions(orgId, period),
    getFindings(head, period),
    supabase.from("fuel_invoices").select("id, provider, period_from, period_to, invoice_no, net_total, gross_total, note, source")
      .eq("organization_id", head).gte("period_from", period.from).lte("period_from", period.to)
      .order("period_from").order("id").limit(50),
    // Документы счетов месяца — половина подтверждённой ими заправки (halfRows), как у загрузчика.
    supabase.from("fuel_statements").select("id, period_from, period_to")
      .eq("organization_id", head).eq("source_kind", "invoice_pdf")
      .gte("period_from", period.from).lte("period_from", period.to).order("id").limit(50),
    companyScope(session),
  ]);
  if (invoicesRes.error) throw new Error(`fuel month invoices: ${invoicesRes.error.message}`);
  if (docsRes.error) throw new Error(`fuel month invoice docs: ${docsRes.error.message}`);
  const byDoc = docHalves((docsRes.data ?? []) as { id: string; period_from: string | null; period_to: string | null }[]);
  const view = views[0];
  if (!view) notFound();
  const invoices = (invoicesRes.data ?? []) as InvoiceRow[];
  const { input, summary, status } = view;
  const marks = activeMarks(input.events);

  // ── Что человеку доступно ────────────────────────────────────────────────────
  const canEdit = canEditModule(session, "fuel");
  const beforeStart = status === "before_start";
  // Закрыт и хвостов нет: пометки и пробег не правят, вход — «Открыть снова». Месяц, закрытый
  // по журналу, но с хвостами (статус «открыт снова»), правится как открытый: сервер сам
  // дописывает в журнал системное «открыт снова» перед действием (`monthGate`).
  const closed = status === "closed";
  // «Скачать PDF» — ровно тогда, когда ниже стоит блок «Итог месяца»: тем же правилом и по тому же
  // журналу, что уже прочитан (маршрут проверяет то же самое ещё раз).
  const hasSummaryPdf = summarySectionKind(status, snapshotState(input.events)) === "block";
  const allowed = (gate: string) => gate === "ok" || gate === "sync_reopen";
  // Решения у находок и привязка: право записи и месяц не «до начала аудита».
  const canDecide = canEdit && !beforeStart;
  // Пометки («вне аудита», принять расхождение): ещё и месяц закончился и не закрыт.
  const canMark = canEdit && allowed(markGate(view));
  // Почему кнопок нет вовсе — одна причина на экран.
  // Сначала — есть ли у человека право записи вообще: тому, кто только смотрит, «выбери
  // локацию» ничего бы не дало. Затем — что мешает праву: «Все локации» или подписка.
  const accessKey = accessNoteKey({
    canEdit, beforeStart, hasEditRight: moduleEditRightIgnoringScope(session, "fuel"), allScope: isPickScope(session), canWrite: canWrite(session),
  });
  const accessNote = accessKey ? t(locale, accessKey) : null;
  // Почему в шагах 1 и 3 нет пометок, хотя право есть.
  const markKey = markNoteKey({ canEdit, beforeStart, status });
  const markNote = markKey ? t(locale, markKey) : null;
  // Шаг 4: как считается пробег к норме — или что за этот месяц он больше не считается.
  const kmKey = kmNoteKey({ month, today: input.today, status });
  const kmNote = kmKey ? t(locale, kmKey) : null;

  // ── Находки месяца: ровно те, что считает загрузчик ──────────────────────────
  const ofMonth = new Set(input.findings.map((f) => f.id));
  const findings = monthFindings.filter((f) => ofMonth.has(f.id));
  const groups = splitForMonth(findings, lateSoftCutoff(marks));

  const monthVehicleIds = input.vehicles.map((v) => v.id);
  const vehicleIds = [...new Set([
    ...findings.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id)),
    ...monthVehicleIds,
    ...input.events.map((e) => e.vehicle_id).filter((id): id is string => Boolean(id)),
  ])];
  const cardIds = findings.map((f) => f.card_id).filter((id): id is string => Boolean(id));
  const actorIds = [...new Set([
    ...findings.map((f) => f.status_by),
    ...input.events.map((e) => e.actor_id),
  ].filter((id): id is string => Boolean(id)))];
  const journalId = typeof sp.journal === "string" && isUuid(sp.journal) && monthVehicleIds.includes(sp.journal) ? sp.journal : null;

  // Машины, которым шаг просит пробег: только им нужна подсказка трекера (и только тем, кто может внести).
  // «Нет показания» считаем один раз: тот же набор идёт в строки шага (`missing` ниже).
  const missingIds = new Set(
    input.vehicles
      .filter((v) => monthSummary({ ...input, reconcile: false, events: [], findings: [], vehicles: [v] }).step3 === 1)
      .map((v) => v.id),
  );
  const askIds = canEdit ? [...missingIds].filter((id) => !marks.excludedVehicles.has(id)) : [];

  // Вторая волна — всё, что зависит только от списков первой: подписи, где числятся машины и
  // карты, пачки «Указать машину», водители месяца, имена, последние показания и журнал
  // пробега одной раскрытой машины.
  const [labels, places, batches, periodDrivers, names, readings, journalData, tracker] = await Promise.all([
    subjectLabels(orgId, vehicleIds, cardIds),
    companySubjectPlaces(session, vehicleIds, cardIds),
    loadAuditBatches(session, findings),
    vehiclePeriodDrivers(session, vehicleIds, period, tz, scope),
    actorNames(orgId, actorIds),
    lastReadings(scope, monthVehicleIds),
    journalId ? vehicleJournal(scope, orgId, journalId, session.organization) : Promise.resolve(null),
    trackerPrefills(scope, session.organization, askIds),
  ]);

  // Подпись машины — «госномер · водитель периода»; id водителя нужен блокам шага «Находки».
  const drivers = new Map([...periodDrivers].map(([vehicleId, d]) => [vehicleId, d.name]));
  // Чей блок у каждой находки: держатель карты в день заправки, иначе карта; у находок по
  // машине — водитель периода (`person-blocks.ts`). Заправки месяца уже прочитаны выше.
  const owners = findingOwners(findings, txs, periodDrivers);

  const former = t(locale, "fuelFormerEmployee");
  // Подпись под пометкой — то же правило, что у «закрыл» и ленты журнала: имя из команды,
  // иначе записанное базой в событие, и лишь без обоих — «бывший сотрудник».
  const signerOf = (e: Pick<FuelAuditMonthEvent, "actor_id" | "details">) => eventActorName(e, names) ?? former;
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const vehicleLinks = new Map<string, string | null>();
  for (const id of vehicleIds) {
    const place = places.vehicles.get(id);
    vehicleLinks.set(id, place ? vehicleHref(session, { id, organization_id: place.orgId }) : null);
  }

  // «Норму меняют в „Операции → Туры“» — ссылкой на «Туры» ЛОКАЦИИ МАШИНЫ: норма хранится по локации.
  const mayEditFlexNorm = canEditFlexNorm(session);
  const flexNormLinks = new Map<string, FlexNormLink>();
  if (mayEditFlexNorm) {
    const depotIds = session.depots.map((d) => d.id);
    for (const id of vehicleIds) {
      flexNormLinks.set(id, flexNormLink({ vehicleOrgId: places.vehicles.get(id)?.orgId ?? null, hereOrgId: here, depotIds }));
    }
  }

  const shared: FindingListShared = {
    // Машину у заправки в закрытом месяце не меняют — сервер откажет (`monthGate`).
    locale, tz, canEdit: canDecide, canRebind: canDecide && !closed, readOnly: beforeStart, labels, drivers, places, here, cardOrgs: cardReadOrgIds(session), vehicleLinks, batches, names, owners,
    // Где менять норму, карточка пишет только тому, кто её поменяет (см. `canEditFlexNorm`).
    canEditFlexNorm: mayEditFlexNorm,
    flexNormLinks,
  };

  // ── Шаг 1: половины счёта ────────────────────────────────────────────────────
  const live = txs.filter((r) => !r.voided_at);
  const settled = (half: 1 | 2): HalfState => ({ half, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null });
  const halfViews = monthHalves(month).map((range, i): HalfView => {
    const half = (i + 1) as 1 | 2;
    const state = input.halves[i];
    // Строки и итог счёта половины — теми же функциями, что у загрузчика месяца: «сходится»
    // на сервере и сумма на экране считаются об одном.
    const totals = summarize(halfRows(txs, range, byDoc));
    const own = halfInvoices(invoices, range);
    const invoice = halfInvoiceTotal(own);
    const accepted = marks.acceptedHalves.get(half);
    // Ручной итог — только у половины без загруженного счёта: ни одного итога (внести) либо
    // один ручной (исправить, убрать). Провайдер — внесённого итога, иначе заправок половины.
    const manualRow = own.length === 1 && own[0].source !== "invoice_pdf" ? own[0] : null;
    const manual = own.length === 0 || manualRow
      ? { provider: manualRow?.provider ?? halfRows(live, range, byDoc)[0]?.provider ?? "hoyer", invoice: manualRow }
      : null;
    return {
      half,
      from: range.from,
      to: range.to,
      hasInvoice: state.hasInvoice,
      invoiceNos: own.map((inv) => inv.invoice_no?.trim() ?? "").filter(Boolean),
      invoiceDate: state.invoiceDate,
      netTotal: invoice?.net_total ?? null,
      rows: totals.count,
      netOurs: totals.netAmount,
      matches: state.matches,
      netDiff: state.netDiff,
      causes: invoice && !state.matches ? explainDiff({ totals, rec: reconcile(totals, invoice), invoiceGross: invoice.gross_total }) : [],
      // Единица ли половина — спрашиваем у той же `monthSummary`, что считает «осталось N»:
      // вторая половина подставлена сошедшейся, остальной вход пуст.
      open: monthSummary({
        ...input, findings: [], vehicles: [], halves: half === 1 ? [state, settled(2)] : [settled(1), state],
      }).step1 === 1,
      manual,
      accepted: accepted
        ? { reason: accepted.reason, who: signerOf(accepted), at: accepted.created_at, noInvoice: accepted.details?.no_invoice === true }
        : null,
    };
  }) as [HalfView, HalfView];

  // ── Шаг 2: привязка ──────────────────────────────────────────────────────────
  // AdBlue вне аудита (12.11): привязки не просит, в счёт шага не идёт ни сверху, ни снизу —
  // иначе «все заправки привязаны» стало бы неправдой из-за мочевины с общей карты.
  const bindable = live.filter((r) => isAuditedProduct(r.product)).length;
  // Заправки спокойных A9 — до начала журнала и FLEX (№601, №602) — не просят привязки
  // так, как дыра в журнале: плашка «слишком много без привязки» их не считает.
  const calmA9 = groups.bindingCalm.reduce((sum, f) => sum + Number(f.details?.count ?? 0), 0);
  const unassigned = Math.max(0, live.filter(needsBinding).length - calmA9);
  const blocked = bindable > 0 && unassigned / bindable > UNASSIGNED_BLOCK_SHARE;
  // Ушедшие группы показываем только ради отмены привязки.
  const withUndo = groups.gone.filter((f) => (batches.get(f.id)?.length ?? 0) > 0);
  const assignedGone = withUndo.filter((f) => f.rule === "A9");
  // Шаг 4: находка по заправке после перепривязки обычно перестаёт срабатывать — отмена
  // привязки остаётся при ней.
  const reassignedGone = withUndo.filter((f) => f.rule !== "A9");

  // ── Шаг 3: пробег ────────────────────────────────────────────────────────────
  const odoVehicles: OdoVehicle[] = input.vehicles.map((v) => {
    const place = places.vehicles.get(v.id);
    const mark = marks.excludedVehicles.get(v.id);
    const reading = readings.get(v.id);
    return {
      id: v.id,
      plate: labels.vehicles.get(v.id)?.plate_number ?? "",
      driver: drivers.get(v.id) ?? null,
      href: vehicleLinks.get(v.id) ?? null,
      place: place && place.orgId !== here ? (place.place?.name ?? "") : null,
      // То же правило «нет показания к концу месяца», что в счётчике; пометки отброшены.
      missing: missingIds.has(v.id),
      // Число и источник — из журнала; не прочитались — остаётся дата, которую знает загрузчик.
      last: reading
        ? { date: formatDate(reading.at, tz, locale), km: reading.km, source: reading.source }
        : v.lastOdometerAt ? { date: day(v.lastOdometerAt.slice(0, 10)), km: null, source: null } : null,
      prefill: tracker.prefills[v.id] ?? null,
      currentOdometer: tracker.current.get(v.id) ?? 0,
      excluded: mark ? { reason: mark.reason, who: signerOf(mark), at: mark.created_at } : null,
    };
  }).sort((a, b) => a.plate.localeCompare(b.plate) || a.id.localeCompare(b.id));
  const canEnter = canEdit && monthVehicleIds.length > 0 && allowed(odometerGate(view, monthVehicleIds[0]));
  // Аннулирует показание действие месяца — для машины любой локации, по тому же правилу, что «Внести».
  const journal: OdoJournal | null = journalId && journalData
    ? { vehicleId: journalId, entries: journalData, canVoid: canEnter }
    : null;

  // ── Шапка ────────────────────────────────────────────────────────────────────
  const counted = !beforeStart;
  // Всего единиц месяца на момент открытия: решённые и оставшиеся вместе (`monthProgress`).
  const { total, done, percent } = monthProgress({
    reconcile: input.reconcile,
    summary,
    binding: groups.binding.length + groups.bindingDecided.length,
    vehicles: input.vehicles.length,
    findings: groups.open.length + groups.decided.filter((f) => f.severity !== "info").length,
  });
  const audited = input.vehicles.filter((v) => !marks.excludedVehicles.has(v.id)).length;
  const monthEnd = day(period.to);
  const today = todayIn(tz);
  const statusLine =
    status === "closed"
      ? [view.closedBy ?? (view.closedAt ? former : null), view.closedAt ? formatDateTime(view.closedAt, tz, locale) : null].filter(Boolean).join(", ")
      : status === "reopened"
        ? [reopenReasonText(locale, view.reopenEvent), view.reopenEvent ? formatDateTime(view.reopenEvent.created_at, tz, locale) : null].filter(Boolean).join(" · ")
        : status === "running"
          ? tFormat(locale, "fuelMonthRunningUntil", { date: monthEnd })
          : "";
  const tone =
    status === "closed" || status === "ready" ? "bg-success/15 text-success"
      : status === "reopened" || status === "waiting_invoice" ? "bg-warning/15 text-warning"
      : status === "in_work" ? "bg-accent/10 text-accent"
      : "bg-muted text-muted-foreground";

  // ── Низ ──────────────────────────────────────────────────────────────────────
  const workable = monthWorkable(status);
  const hint = closeHint(summary);
  const closable = hint.closable;
  const showClose = canEdit && workable && !closed;
  const closeHintText = hint.withCount ? tFormat(locale, hint.key, { n: String(summary.left) }) : t(locale, hint.key);
  const footerNote = accessNote ?? (canEdit && status === "running" ? tFormat(locale, "fuelMonthRunningUntil", { date: monthEnd }) : null);

  // У фирмы без сверки счетов шагов три, и номера идут подряд.
  const shift = input.reconcile ? 1 : 0;
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {/* «Назад» к списку месяцев — стрелка оболочки: своей ссылки рядом с ней не ставим. */}
          <h1 className="page-title">{monthLabel(month, locale)}</h1>
        </div>
        <AuditMenu locale={locale} canEdit={canEdit} canFleet={hasModuleAccess(session, "fleet")} />
      </div>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}>{t(locale, statusLabelKey(status))}</span>
          {(counted || hasSummaryPdf) && (
            <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
              {counted && (
                <span className={`text-sm font-semibold tabular-nums ${summary.left > 0 ? "" : "text-success"}`}>
                  {tFormat(locale, "fuelSubLeft", { n: String(summary.left) })}
                </span>
              )}
              {/* «Скачать PDF»: тот же полный отчёт, что уходит владельцам письмом. Показ решает
                  страница по журналу месяца сразу, а не блок итога, который догружается ниже. */}
              {hasSummaryPdf && (
                <DownloadLink
                  href={summaryPdfHref(month, locale)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  <AppIcon name="download" className="size-3.5" />
                  {t(locale, "rptDownloadPdf")}
                </DownloadLink>
              )}
            </span>
          )}
        </div>
        {statusLine && <p className="text-xs leading-snug tabular-nums text-muted-foreground">{statusLine}</p>}
        {/* Месяц без заправок: полоса на 100 % без подписи «N из M» читается как «всё проверено» (прогон 17.11.2026). */}
        {counted && total > 0 && (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-label={tFormat(locale, "fuelMonthProgress", { done: String(done), total: String(total) })}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className={`h-full rounded-full ${summary.left === 0 ? "bg-success-vivid" : "bg-accent"}`} style={{ width: `${percent}%` }} />
          </div>
        )}
        {counted && total > 0 && (
          <p className="text-xs tabular-nums text-muted-foreground">
            {tFormat(locale, "fuelMonthProgress", { done: String(done), total: String(total) })}
          </p>
        )}
        {counted && summary.waitingInvoice && status !== "waiting_invoice" && (
          <p className="text-xs leading-snug text-warning">{t(locale, "fuelSubNoInvoice")}</p>
        )}
        {/* Месяц можно закрыть, не проверив расход (решение 7) — поэтому шапка говорит это прямо. */}
        {counted && summary.noConsumption > 0 && (
          <p className="text-xs leading-snug tabular-nums text-warning">
            {tFormat(locale, "fuelMonthNoConsumption", { n: String(summary.noConsumption), m: String(audited) })}
          </p>
        )}
        {counted && summary.lateSoft > 0 && (
          <p className="text-xs leading-snug tabular-nums text-muted-foreground">
            {tFormat(locale, "fuelSubLate", { n: String(summary.lateSoft) })}
          </p>
        )}
        {counted && view.deadline && (
          <p className="text-xs leading-snug tabular-nums text-muted-foreground">
            {tFormat(locale, view.deadline < today ? "fuelSubObjectionExpired" : "fuelSubObjection", { date: day(view.deadline) })}
          </p>
        )}
      </section>

      {accessNote && <p className="rounded-2xl bg-muted p-3 text-sm leading-snug text-muted-foreground">{accessNote}</p>}

      {/* Итог закрытого месяца — перед шагами: стримится отдельно, шаги видны сразу. Правда месяца
          — его статус (закрыт / открыт снова), поэтому секция решает по `view.status`. */}
      {(status === "closed" || status === "reopened") && (
        <Suspense fallback={<SummarySkeleton locale={locale} />}>
          <MonthSummarySection
            session={requireFuelRead(session)}
            view={view}
            locale={locale}
            tz={tz}
            canEdit={canEdit}
            canResendMail={canEdit && !isDemoSession(session) && session.isPlatformAdmin}
            steps={{ binding: shift + 1, findings: shift + 3 }}
            findings={findings}
          />
        </Suspense>
      )}
      {/* «Примечание не сохранено»: коллега закрыл месяц раньше. Под итогом — плашка зовёт смотреть «выше». */}
      <DroppedNoteNotice month={month} />

      {input.reconcile && (
        <StepInvoices
          n={1}
          month={month}
          halves={halfViews}
          left={summary.step1}
          locale={locale}
          tz={tz}
          canMark={canMark}
          canUpload={canDecide}
          // Ручной итог — правка месяца: в закрытом сервер откажет «сначала открой».
          canInvoice={canDecide && !closed}
          canAddInvoice={canDecide && !closed}
          plain={beforeStart}
          note={markNote}
        />
      )}
      <StepBinding
        n={shift + 1}
        left={summary.step2}
        rows={bindable}
        unassigned={unassigned}
        blocked={blocked}
        canFixCards={canDecide}
        open={sortForMonth(groups.binding)}
        decided={sortForMonth(groups.bindingDecided)}
        calm={sortForMonth(groups.bindingCalm)}
        gone={assignedGone}
        plain={beforeStart}
        // В закрытом месяце привязку не меняют: кнопок нет, причина — словами.
        note={canDecide && closed ? t(locale, "fuelMonthNoteClosed") : null}
        shared={shared}
      />
      <StepOdometer
        n={shift + 2}
        month={month}
        monthEnd={monthEnd}
        left={summary.step3}
        vehicles={odoVehicles}
        canMark={canMark}
        canEnter={canEnter}
        journal={journal}
        tz={tz}
        plain={beforeStart}
        note={markNote}
      />
      <StepFindings
        n={shift + 3}
        left={summary.step4}
        open={sortForMonth(groups.open)}
        decided={sortForMonth(groups.decided)}
        late={sortForMonth(groups.late)}
        setup={sortForMonth(groups.setup)}
        assigned={reassignedGone}
        canFixPrices={canDecide}
        plain={beforeStart}
        note={kmNote}
        shared={shared}
      />

      <MonthFooter
        month={month}
        showClose={showClose}
        closable={closable}
        closeHint={closeHintText}
        showReopen={canEdit && closed}
        reopenHint={t(locale, "fuelMonthReopenHint")}
        note={footerNote}
      />

      <MonthJournal
        events={input.events}
        names={names}
        plates={new Map([...labels.vehicles].map(([id, v]) => [id, v.plate_number]))}
        locale={locale}
        tz={tz}
      />

      {/* «Назад» с карточки заправки, карты или машины возвращает на то же место экрана —
          и к тем же раскрытым блокам шага «Находки»: сначала раскрыть, потом листать. */}
      <DetailsKeeper />
      <HashOpener />
      <ScrollKeeper />
    </div>
  );
}
