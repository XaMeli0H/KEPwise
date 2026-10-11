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
import { notFound, redirect } from "next/navigation";
import {
  canEditModule, canWrite, getSessionContext, hasModuleAccess, isAdmin, moduleEditRightIgnoringScope,
} from "@/lib/auth/session";
import { isAllScope } from "@/lib/auth/scope";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { activeMarks, monthHalves, monthSummary, type HalfState } from "@/lib/fuel-audit/month";
import { markGate, monthWorkable, odometerGate, parseMonthKey } from "@/lib/fuel-audit/month-actions";
import { actorNames, loadMonthViews } from "@/lib/fuel-audit/month-server";
import { monthTitle, reopenReasonText, statusLabelKey } from "@/lib/fuel-audit/month-text";
import { resolvePeriod } from "@/lib/fuel-audit/period";
import { getTransactions } from "@/lib/fuel-audit/query";
import { getFindings, getSubjectLabels, sortForMonth, splitForMonth } from "@/lib/fuel-audit/findings-query";
import {
  companyScope, companySubjectPlaces, loadAuditBatches, type CompanyScope,
} from "@/lib/fuel-audit/finding-details-server";
import { vehicleDriverNames } from "@/lib/fuel-audit/vehicle-drivers-server";
import { explainDiff } from "@/lib/fuel-audit/explain-diff";
import { reconcile, summarize } from "@/lib/fuel-audit/totals";
import { UNASSIGNED_BLOCK_SHARE } from "@/lib/fuel-audit/readiness";
import { isUuid } from "@/lib/fuel-audit/validate";
import { getManualOdometerPoints } from "@/lib/fuel/query";
import { vehicleHref } from "@/lib/fuel/vehicle-link";
import type { ReportDb } from "@/lib/reports/export-db-server";
import type { OdometerJournalEntry } from "@/lib/inspection/odometer";
import { ScrollKeeper } from "@/components/layout/scroll-keeper";
import { AuditMenu } from "@/components/fuel-audit/audit-menu";
import type { FindingListShared } from "@/components/fuel-audit/finding-list";
import { StepInvoices, type HalfView } from "@/components/fuel-audit/month/step-invoices";
import { StepBinding } from "@/components/fuel-audit/month/step-binding";
import { StepOdometer, type OdoJournal, type OdoVehicle } from "@/components/fuel-audit/month/step-odometer";
import { StepFindings } from "@/components/fuel-audit/month/step-findings";
import { MonthFooter } from "@/components/fuel-audit/month/month-footer";
import { MonthJournal } from "@/components/fuel-audit/month/month-journal";

/** Значений в одном `in(...)`: длинный список не влезает в адрес запроса. */
const IDS_PER_QUERY = 50;

type InvoiceRow = {
  id: string; period_from: string; period_to: string; invoice_no: string | null;
  net_total: number | string; gross_total: number | string | null; source: string;
};

type LastReading = { at: string; km: number | null; source: string | null };

const cents = (v: number | string) => Math.round(Number(v) * 100);

/**
 * Последнее неаннулированное показание машин месяца — «откуда пробег» в шаге 3. Момент
 * последнего показания отдаёт та же функция базы, что у загрузчика месяца (один вызов на все
 * машины, по индексу); само показание дочитывается по точному моменту — строк столько же,
 * сколько машин, а не вся история журнала. Служебный клиент `companyScope`: показания машины
 * депо лежат в журнале депо, и граница — локации компании этой сессии.
 */
async function lastReadings(scope: CompanyScope, vehicleIds: readonly string[]): Promise<Map<string, LastReading>> {
  const out = new Map<string, LastReading>();
  if (vehicleIds.length === 0) return out;
  const tail = await scope.db.rpc("fuel_month_odometer_tail", { p_org_ids: scope.orgIds, p_vehicle_ids: [...vehicleIds] });
  if (tail.error) throw new Error(`fuel month odometer tail: ${tail.error.message}`);
  const rows = ((tail.data ?? []) as { vehicle_id: string; last_at: string }[]).filter((r) => typeof r.last_at === "string");
  for (const r of rows) out.set(r.vehicle_id, { at: r.last_at, km: null, source: null });
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(rows.length / IDS_PER_QUERY) }, (_, i) => rows.slice(i * IDS_PER_QUERY, (i + 1) * IDS_PER_QUERY)).map((part) =>
      scope.db.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at, source")
        .in("organization_id", scope.orgIds).in("vehicle_id", part.map((r) => r.vehicle_id))
        .in("recorded_at", part.map((r) => r.last_at)).is("voided_at", null)
        .order("recorded_at", { ascending: false }).order("id").limit(1000)),
  );
  for (const { data, error } of pages) {
    // Число и источник — подпись к дате: без них строка машины остаётся правдивой.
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
  return out;
}

/**
 * «Журнал пробега» одной машины шага 3 — только той, что раскрыта (параметр адреса), а не
 * всех сразу. Машина другой локации читается служебным клиентом `companyScope`; аннулировать
 * её показания можно только в её локации.
 */
async function vehicleJournal(
  scope: CompanyScope,
  here: string,
  vehicleId: string,
): Promise<{ entries: OdometerJournalEntry[]; orgId: string } | null> {
  const { data, error } = await scope.db.from("vehicles").select("organization_id")
    .eq("id", vehicleId).in("organization_id", scope.orgIds).maybeSingle();
  if (error) throw new Error(`fuel month journal vehicle: ${error.message}`);
  if (!data) return null;
  const orgId = data.organization_id as string;
  const entries = await getManualOdometerPoints(orgId, vehicleId, orgId === here ? undefined : (scope.db as unknown as ReportDb));
  return { entries, orgId };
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
  const [views, txs, monthFindings, invoicesRes, scope] = await Promise.all([
    loadMonthViews(orgId, tz, [month]),
    getTransactions(orgId, period),
    getFindings(head, period),
    supabase.from("fuel_invoices").select("id, period_from, period_to, invoice_no, net_total, gross_total, source")
      .eq("organization_id", head).gte("period_from", period.from).lte("period_from", period.to)
      .order("period_from").order("id").limit(50),
    companyScope(session),
  ]);
  if (invoicesRes.error) throw new Error(`fuel month invoices: ${invoicesRes.error.message}`);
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
  const allowed = (gate: string) => gate === "ok" || gate === "sync_reopen";
  // Решения у находок и привязка: право записи и месяц не «до начала аудита».
  const canDecide = canEdit && !beforeStart;
  // Пометки («вне аудита», принять расхождение): ещё и месяц закончился и не закрыт.
  const canMark = canEdit && allowed(markGate(view));
  // Почему кнопок нет вовсе — одна причина на экран.
  const accessNote = canEdit
    ? beforeStart ? t(locale, "fuelMonthNoteBeforeStart") : null
    : isAllScope(session) ? t(locale, "fuelMonthNoteAllLoc")
      // Право есть, а писать не даёт подписка: плашка подписки стоит сверху, здесь — следствие.
      : moduleEditRightIgnoringScope(session, "fuel") && !canWrite(session) ? t(locale, "fuelMonthNoteBilling")
      : t(locale, "fuelMonthNoteViewOnly");
  // Почему в шагах 1 и 3 нет пометок, хотя право есть.
  const markNote = !canEdit || beforeStart ? null
    : status === "running" ? t(locale, "fuelMonthNoteRunning")
    : closed ? t(locale, "fuelMonthNoteClosed")
    : null;

  // ── Находки месяца: ровно те, что считает загрузчик ──────────────────────────
  const ofMonth = new Set(input.findings.map((f) => f.id));
  const findings = monthFindings.filter((f) => ofMonth.has(f.id));
  const groups = splitForMonth(findings, marks.lastClose?.created_at ?? null);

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

  // Вторая волна — всё, что зависит только от списков первой: подписи, где числятся машины и
  // карты, пачки «Указать машину», водители месяца, имена, последние показания и журнал
  // пробега одной раскрытой машины.
  const [labels, places, batches, drivers, names, readings, journalData] = await Promise.all([
    getSubjectLabels(orgId, vehicleIds, cardIds),
    companySubjectPlaces(session, vehicleIds, cardIds),
    loadAuditBatches(session, findings),
    vehicleDriverNames(session, vehicleIds, period, tz, scope),
    actorNames(orgId, actorIds),
    lastReadings(scope, monthVehicleIds),
    journalId ? vehicleJournal(scope, here, journalId) : Promise.resolve(null),
  ]);

  const former = t(locale, "fuelFormerEmployee");
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? former) : former);
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const vehicleLinks = new Map<string, string | null>();
  for (const id of vehicleIds) {
    const place = places.vehicles.get(id);
    vehicleLinks.set(id, place ? vehicleHref(session, { id, organization_id: place.orgId }) : null);
  }

  const shared: FindingListShared = {
    locale, tz, canEdit: canDecide, readOnly: beforeStart, labels, drivers, places, here, vehicleLinks, batches, names,
  };

  // ── Шаг 1: половины счёта ────────────────────────────────────────────────────
  const settled = (half: 1 | 2): HalfState => ({ half, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null });
  const halfViews = monthHalves(month).map((range, i): HalfView => {
    const half = (i + 1) as 1 | 2;
    const state = input.halves[i];
    const totals = summarize(txs.filter((r) => {
      const d = r.occurred_local.slice(0, 10);
      return d >= range.from && d <= range.to;
    }));
    const own = invoices.filter((inv) => inv.period_from === range.from && inv.period_to === range.to);
    // Итоги нескольких провайдеров за половину складываются — как в загрузчике месяца.
    const invoice = own.length === 0 ? null : {
      net_total: own.reduce((sum, inv) => sum + cents(inv.net_total), 0) / 100,
      gross_total: own.some((inv) => inv.gross_total == null) ? null : own.reduce((sum, inv) => sum + cents(inv.gross_total ?? 0), 0) / 100,
    };
    const accepted = marks.acceptedHalves.get(half);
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
      accepted: accepted
        ? { reason: accepted.reason, who: nameOf(accepted.actor_id), at: accepted.created_at, noInvoice: accepted.details?.no_invoice === true }
        : null,
    };
  }) as [HalfView, HalfView];

  // ── Шаг 2: привязка ──────────────────────────────────────────────────────────
  const live = txs.filter((r) => !r.voided_at);
  const unassigned = live.filter((r) => r.resolution !== "resolved" && r.resolution !== "override").length;
  const blocked = live.length > 0 && unassigned / live.length > UNASSIGNED_BLOCK_SHARE;
  // Ушедшие группы показываем только ради отмены привязки.
  const assignedGone = groups.gone.filter((f) => f.rule === "A9" && (batches.get(f.id)?.length ?? 0) > 0);

  // ── Шаг 3: пробег ────────────────────────────────────────────────────────────
  const odoVehicles: OdoVehicle[] = input.vehicles.map((v) => {
    const place = places.vehicles.get(v.id);
    const mark = marks.excludedVehicles.get(v.id);
    return {
      id: v.id,
      plate: labels.vehicles.get(v.id)?.plate_number ?? "",
      driver: drivers.get(v.id) ?? null,
      href: vehicleLinks.get(v.id) ?? null,
      place: place && place.orgId !== here ? (place.place?.name ?? "") : null,
      // То же правило «нет показания к концу месяца», что в счётчике; пометки отброшены.
      missing: monthSummary({ ...input, reconcile: false, events: [], findings: [], vehicles: [v] }).step3 === 1,
      last: readings.get(v.id) ?? null,
      excluded: mark ? { reason: mark.reason, who: nameOf(mark.actor_id), at: mark.created_at } : null,
    };
  }).sort((a, b) => a.plate.localeCompare(b.plate) || a.id.localeCompare(b.id));
  const canEnter = canEdit && monthVehicleIds.length > 0 && allowed(odometerGate(view, monthVehicleIds[0]));
  const journal: OdoJournal | null = journalId && journalData
    ? {
        vehicleId: journalId,
        entries: journalData.entries,
        canVoid: canDecide && journalData.orgId === here,
        elsewhere: journalData.orgId === here ? null : (scope.places.get(journalData.orgId)?.name ?? ""),
      }
    : null;

  // ── Шапка ────────────────────────────────────────────────────────────────────
  const counted = !beforeStart;
  // Всего единиц месяца на момент открытия: решённые и оставшиеся вместе.
  const total =
    (input.reconcile ? 2 : 0) +
    Math.max(summary.step2, groups.binding.length + groups.bindingDecided.length) +
    Math.max(summary.step3, input.vehicles.length) +
    Math.max(summary.step4, groups.open.length + groups.decided.filter((f) => f.severity !== "info").length);
  const done = Math.max(0, total - summary.left);
  const percent = total > 0 ? Math.round((done / total) * 100) : summary.left === 0 ? 100 : 0;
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
  const closable = summary.left === 0 && !summary.waitingInvoice;
  const showClose = canEdit && workable && !closed;
  const closeHint = closable
    ? t(locale, "fuelMonthCloseReady")
    : summary.left > 0
      ? tFormat(locale, summary.waitingInvoice ? "fuelMonthCloseLeftInvoice" : "fuelMonthCloseLeft", { n: String(summary.left) })
      : t(locale, "fuelMonthCloseInvoice");
  const footerNote = accessNote ?? (canEdit && status === "running" ? tFormat(locale, "fuelMonthRunningUntil", { date: monthEnd }) : null);

  // У фирмы без сверки счетов шагов три, и номера идут подряд.
  const shift = input.reconcile ? 1 : 0;
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {/* «Назад» к списку месяцев — стрелка оболочки: своей ссылки рядом с ней не ставим. */}
          <h1 className="text-xl font-semibold capitalize">{monthTitle(locale, month)}</h1>
        </div>
        <AuditMenu locale={locale} canEdit={canEdit} />
      </div>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}>{t(locale, statusLabelKey(status))}</span>
          {counted && (
            <span className={`text-sm font-semibold tabular-nums ${summary.left > 0 ? "" : "text-success"}`}>
              {tFormat(locale, "fuelSubLeft", { n: String(summary.left) })}
            </span>
          )}
        </div>
        {statusLine && <p className="text-xs leading-snug tabular-nums text-muted-foreground">{statusLine}</p>}
        {counted && (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-label={tFormat(locale, "fuelMonthProgress", { done: String(done), total: String(total) })}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className={`h-full rounded-full ${summary.left === 0 ? "bg-success" : "bg-accent"}`} style={{ width: `${percent}%` }} />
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
          note={markNote}
        />
      )}
      <StepBinding
        n={shift + 1}
        left={summary.step2}
        rows={live.length}
        unassigned={unassigned}
        blocked={blocked}
        canFixCards={canDecide}
        open={sortForMonth(groups.binding)}
        decided={sortForMonth(groups.bindingDecided)}
        gone={assignedGone}
        note={null}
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
        note={markNote}
      />
      <StepFindings
        n={shift + 3}
        left={summary.step4}
        open={sortForMonth(groups.open)}
        decided={sortForMonth(groups.decided)}
        late={sortForMonth(groups.late)}
        setup={sortForMonth(groups.setup)}
        canFixPrices={canDecide}
        note={null}
        shared={shared}
      />

      <MonthFooter
        month={month}
        showClose={showClose}
        closable={closable}
        closeHint={closeHint}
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

      {/* «Назад» с карточки заправки, карты или машины возвращает на то же место экрана. */}
      <ScrollKeeper />
    </div>
  );
}
