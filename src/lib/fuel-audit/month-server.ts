// src/lib/fuel-audit/month-server.ts — единый загрузчик месяцев аудита топлива (спек § 3.5).
//
// ОДИН ВХОД НА ВСЕХ. Экран месяца, список месяцев, `closeMonth`, проверка «открыть снова» в
// пересчёте и ассистент читают месяц только отсюда. Заправки, находки, счета и журнал лежат в
// голове компании (230), а машины и показания пробега — в локациях; RLS отдал бы их каждому
// по-своему, и сотрудник депо увидел бы «осталось 3» там, где головной офис видит «готов к
// закрытию». Поэтому чтение — служебным клиентом, по голове и по списку локаций компании.
//
// РАЗ КЛЮЧ СЛУЖЕБНЫЙ — ТА ЖЕ УЗОСТЬ, ЧТО У ПЕРЕСЧЁТА (findings-server.ts):
//   • звать ТОЛЬКО ПОСЛЕ гарда права на топливо в вызывающем коде — сессии здесь нет;
//   • вход — id любой локации компании, к голове его приводит `fuelHeadOf`; граница чтений —
//     голова и список локаций из `organizations` по голове, не ввод человека;
//   • файл ничего не пишет (чтение не пересчитывает и не открывает месяц — § 3.7);
//   • о людях наружу уходит только `full_name`.
//
// Запросов на вызов — две волны при любом числе месяцев: первая читает всё по общему окну,
// вторая — пробег машин, у которых в окне есть заправки, и имена закрывших. Раскладка по
// месяцам — в памяти (`month-assemble.ts`).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { todayIn } from "@/lib/i18n/datetime";
import { fuelHeadOf } from "./fuel-org-server";
import { addDays } from "./period";
import { chunk, toNum, toNumOrNull } from "./recompute-diff";
import {
  activeMarks, monthHalves, monthOf, monthStatus, monthSummary, objectionDeadline,
  type MonthInput, type MonthKey, type MonthStatusKind, type MonthSummary,
} from "./month";
import {
  buildMonthInputs,
  type MonthFindingRow, type MonthInvoiceDocRow, type MonthInvoicePartRow, type MonthInvoiceRow,
  type MonthOdoRow, type MonthTxRow,
} from "./month-assemble";
import type { FuelAuditMonthEvent } from "@/types/database";

export type MonthView = {
  month: MonthKey;
  input: MonthInput;
  summary: MonthSummary;
  status: MonthStatusKind;
  /** Срок возражения по счёту: самая поздняя дата счёта + 30 дней; без даты счёта — null. */
  deadline: string | null;
  /** Кто и когда закрыл месяц в последний раз — и у месяца, открытого снова. */
  closedBy: string | null;
  closedAt: string | null;
  /** Последнее «открыт снова», пока оно действует; у остальных статусов — null. */
  reopenEvent: FuelAuditMonthEvent | null;
};

/** Служебный клиент: RLS обойдён, границей остаётся `organization_id` в каждом запросе. */
type AdminDb = ReturnType<typeof createAdminClient>;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Значений в одном `in(...)`: длинный список не влезает в адрес запроса. */
const IDS_PER_QUERY = 100;
/** Точек пробега на машину: момент последней и «есть ли вторая» (расход считается от двух). */
const ODO_POINTS = 2;

const TX_COLUMNS =
  "id, occurred_local, vehicle_id, resolution, liters, product, pump_amount_gross, net_amount, price_id, station_id, voided_at, doc_statement_id, doc_net_amount, doc_gross_amount";
const FINDING_COLUMNS =
  "id, rule, severity, status, resolved_gone, status_by, status_at, first_seen_at, subject_kind, transaction_id, period_from, details";
const EVENT_COLUMNS =
  "id, organization_id, month, kind, half, vehicle_id, reason_code, reason, details, actor_id, created_at";

function failed(what: string, error: { message: string } | null): void {
  // Неполный вход — это «готов к закрытию», посчитанное по половине данных. Лучше ошибка
  // на экране, чем месяц, закрытый с непрочитанными находками.
  if (error) throw new Error(`fuel-audit month ${what}: ${error.message}`);
}

/** Колонка date («2026-09-01») → «2026-09»; пусто или не месяц → null. */
function startMonthOf(value: unknown): MonthKey | null {
  if (typeof value !== "string") return null;
  const month = value.trim().slice(0, 7);
  return MONTH_RE.test(month) ? month : null;
}

/** Строка настроек головы: только две колонки месяца. Строки может не быть (решение 20). */
function settingsQuery(db: AdminDb, head: string) {
  return db.from("fuel_audit_settings").select("audit_start_month, reconcile_invoices").eq("organization_id", head).maybeSingle();
}

/** Первая неаннулированная заправка фирмы по местному времени. */
function firstTxQuery(db: AdminDb, head: string) {
  return db.from("fuel_transactions").select("occurred_local").eq("organization_id", head).is("voided_at", null)
    .order("occurred_local").order("id").limit(1).maybeSingle();
}

/** numeric из PostgREST приходит числом, но защищаемся от строки: суммы не должны склеиваться. */
function normalizeTx(row: MonthTxRow): MonthTxRow {
  return {
    ...row,
    liters: toNum(row.liters),
    pump_amount_gross: toNumOrNull(row.pump_amount_gross),
    net_amount: toNumOrNull(row.net_amount),
    doc_net_amount: toNumOrNull(row.doc_net_amount),
    doc_gross_amount: toNumOrNull(row.doc_gross_amount),
  };
}

/**
 * Месяц первой заправки фирмы; заправок нет — null. `anyOrgId` — любая локация компании.
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function firstFuelMonth(anyOrgId: string): Promise<MonthKey | null> {
  const head = await fuelHeadOf(anyOrgId);
  const { data, error } = await firstTxQuery(createAdminClient(), head);
  failed("first transaction", error);
  return data?.occurred_local ? monthOf(data.occurred_local as string) : null;
}

/**
 * Месяц начала аудита (§ 3.2): настройка фирмы, иначе месяц первой заправки; нет ни того,
 * ни другого — null. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function auditStartMonth(anyOrgId: string): Promise<MonthKey | null> {
  const head = await fuelHeadOf(anyOrgId);
  const db = createAdminClient();
  const [settings, first] = await Promise.all([settingsQuery(db, head), firstTxQuery(db, head)]);
  failed("settings", settings.error);
  failed("first transaction", first.error);
  return startMonthOf(settings.data?.audit_start_month)
    ?? (first.data?.occurred_local ? monthOf(first.data.occurred_local as string) : null);
}

/**
 * Имена людей по id аккаунта — для «кто закрыл» и «кто решил». Только `full_name`: почта,
 * телефон и язык человека из профиля наружу не уходят. Кого нет или у кого имя пусто — того
 * нет и в ответе. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО и только с id из данных топлива
 * своей компании (журнал месяца, решения по находкам).
 */
export async function actorNames(ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const db = createAdminClient();
  const pages = await Promise.all(chunk(unique, IDS_PER_QUERY).map((part) =>
    db.from("profiles").select("id, full_name").in("id", part)));
  for (const { data, error } of pages) {
    failed("actor names", error);
    for (const p of data ?? []) {
      const name = typeof p.full_name === "string" ? p.full_name.trim() : "";
      if (name) out.set(p.id as string, name);
    }
  }
  return out;
}

/**
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО. Читает сервисным клиентом по всем локациям
 * компании.
 *
 * `anyOrgId` — любая локация компании (голова или депо): ответ от неё не зависит. `tz` — пояс
 * вызывающего на случай, если у головы он не задан: месяц один на фирму, поэтому «сегодня» и
 * местное время показаний считаются в поясе ГОЛОВЫ, как половины счёта в пересчёте.
 *
 * Месяцы отдаются в порядке запроса. Список из двенадцати месяцев — те же запросы, что для
 * одного: читается общее окно, раскладка в памяти.
 */
export async function loadMonthViews(anyOrgId: string, tz: string, months: readonly MonthKey[]): Promise<MonthView[]> {
  const wanted = [...new Set(months)].filter((m) => MONTH_RE.test(m));
  if (wanted.length === 0) return [];
  const head = await fuelHeadOf(anyOrgId);
  const db = createAdminClient();

  const sorted = [...wanted].sort();
  const from = `${sorted[0]}-01`;
  const to = monthHalves(sorted[sorted.length - 1])[1].to;

  // Первая волна: всё, что лежит в голове, и список локаций компании.
  const [orgs, txs, invoices, invoiceParts, invoiceDocs, findings, events, settings, firstTx] = await Promise.all([
    // Только сама голова и её депо — граница чтений пробега ниже (как `loadCompany` в пересчёте).
    db.from("organizations").select("id, parent_id, timezone").or(`id.eq.${head},parent_id.eq.${head}`).limit(100),
    // Вместе с аннулированными: в счёт и сверку они не идут (отсеивает сборка), но находка
    // по аннулированной заправке узнаёт свой месяц только по её времени.
    readAll<MonthTxRow>((a, b) =>
      db.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", head)
        // Местный календарь, полуоткрытая граница — как у экранов (query.ts).
        .gte("occurred_local", `${from}T00:00`).lt("occurred_local", `${addDays(to, 1)}T00:00`)
        .order("occurred_at").order("id").range(a, b)),
    readAll<MonthInvoiceRow>((a, b) =>
      db.from("fuel_invoices").select("id, period_from, period_to, net_total, gross_total, source, statement_id")
        .eq("organization_id", head).gte("period_from", from).lte("period_from", to)
        .order("period_from").order("id").range(a, b)),
    // Слагаемые итогов (176) — все: строка на загруженный счёт, десятки в год. Отбор по
    // итогам окна потребовал бы третьей волны.
    readAll<MonthInvoicePartRow>((a, b) =>
      db.from("fuel_invoice_parts").select("invoice_id, statement_id").eq("organization_id", head)
        .order("created_at").order("id").range(a, b)),
    // Документы счетов — ради даты счёта. Период документа счёта равен половине (187).
    readAll<MonthInvoiceDocRow>((a, b) =>
      db.from("fuel_statements").select("id, invoice_date").eq("organization_id", head)
        .eq("source_kind", "invoice_pdf").gte("period_from", from).lte("period_from", to)
        .order("period_from").order("id").range(a, b)),
    // `period_from` заполнен у каждой находки и лежит в месяце её заправки или периода,
    // поэтому одного окна хватает и построчным, и периодным. «Не указан бак» отсеет сборка.
    readAll<MonthFindingRow>((a, b) =>
      db.from("fuel_audit_findings").select(FINDING_COLUMNS).eq("organization_id", head)
        .gte("period_from", from).lte("period_from", to).order("id").range(a, b)),
    readAll<FuelAuditMonthEvent>((a, b) =>
      db.from("fuel_audit_month_events").select(EVENT_COLUMNS).eq("organization_id", head)
        .gte("month", from).lte("month", to).order("created_at").order("id").range(a, b)),
    settingsQuery(db, head),
    firstTxQuery(db, head),
  ]);
  failed("company", orgs.error);
  failed("transactions", txs.error);
  failed("invoices", invoices.error);
  failed("invoice parts", invoiceParts.error);
  failed("invoice documents", invoiceDocs.error);
  failed("findings", findings.error);
  failed("events", events.error);
  failed("settings", settings.error);
  failed("first transaction", firstTx.error);

  const company = ((orgs.data ?? []) as { id: string; parent_id: string | null; timezone: string | null }[])
    // Строка под чужим parent_id сюда не попадёт.
    .filter((o) => o.id === head || o.parent_id === head);
  const companyIds = company.length > 0 ? company.map((o) => o.id) : [head];
  const zone = company.find((o) => o.id === head)?.timezone || tz;

  const rows = txs.data.map(normalizeTx);
  // Машины с привязанной живой заправкой в окне — только им нужен пробег.
  const vehicleIds = [...new Set(rows.filter((t) => !t.voided_at && t.vehicle_id).map((t) => t.vehicle_id as string))];
  const closers = events.data.filter((e) => e.kind === "closed" && e.actor_id).map((e) => e.actor_id as string);

  // Вторая волна: по каждой машине — две последние неаннулированные точки (момент последней
  // и «есть ли вторая»). По всем локациям компании: точки машины депо лежат в журнале депо,
  // переехавшей машины — в журнале прежней локации. Годится любое показание позже конца
  // месяца, поэтому точки одни на все запрошенные месяцы.
  const [points, names] = await Promise.all([
    Promise.all(vehicleIds.map((id) =>
      db.from("vehicle_odometer_entries").select("vehicle_id, organization_id, recorded_at")
        .in("organization_id", companyIds).eq("vehicle_id", id).is("voided_at", null)
        .order("recorded_at", { ascending: false }).order("id").limit(ODO_POINTS))),
    actorNames(closers),
  ]);
  const odometer: MonthOdoRow[] = [];
  for (const page of points) {
    failed("odometer", page.error);
    odometer.push(...((page.data ?? []) as MonthOdoRow[]));
  }

  const inputs = buildMonthInputs({
    months: wanted,
    today: todayIn(zone),
    tz: zone,
    auditStart: startMonthOf(settings.data?.audit_start_month)
      ?? (firstTx.data?.occurred_local ? monthOf(firstTx.data.occurred_local as string) : null),
    // Строки настроек нет или колонка пуста — счета сверяем (умолчание схемы, § 3.2).
    reconcile: settings.data?.reconcile_invoices !== false,
    txs: rows,
    findings: findings.data,
    invoices: invoices.data,
    invoiceParts: invoiceParts.data,
    invoiceDocs: invoiceDocs.data,
    events: events.data,
    odometer,
  });

  return inputs.map((input): MonthView => {
    const summary = monthSummary(input);
    const status = monthStatus(input, summary);
    const marks = activeMarks(input.events);
    const closed = marks.lastClose;
    return {
      month: input.month,
      input,
      summary,
      status,
      deadline: objectionDeadline(input.halves),
      closedBy: closed?.actor_id ? names.get(closed.actor_id) ?? null : null,
      closedAt: closed?.created_at ?? null,
      // «Открыт снова» бывает и без события (хвосты после тихо упавшего пересчёта, § 3.4):
      // тогда причины в журнале нет, и старое `reopened` до последнего закрытия не годится.
      reopenEvent: status === "reopened" && marks.lastCloseOrReopen?.kind === "reopened" ? marks.lastCloseOrReopen : null,
    };
  });
}
