// src/lib/fuel-audit/month-assemble.ts — сырые строки базы → вход месяца аудита (спек § 3.1, 3.5).
//
// Чистая половина загрузчика `month-server.ts`: ни клиента Supabase, ни «сейчас». Загрузчик
// читает строки по общему окну всех запрошенных месяцев, а раскладка по месяцам — здесь, в
// памяти: список из двенадцати месяцев стоит столько же запросов, сколько один месяц.
//
// Границу компании держит загрузчик (запросы по голове и по локациям компании). Здесь по
// организации ничего не отсеивается намеренно: машина депо с заправкой в месяце обязана
// попасть в шаг «Пробег» так же, как машина головной, иначе депо и головной офис увидели бы
// разное «осталось N».
import { tzOffsetMinutes } from "@/lib/i18n/datetime";
import {
  activeMarks, findingMonth, monthHalves, monthOf, type HalfState, type MonthInput, type MonthKey,
} from "./month";
import { addDays } from "./period";
import { isAuditedProduct } from "./audited";
import { halfMatches, reconcile, summarize, type TotalsInput } from "./totals";
import type { FuelAuditFinding, FuelAuditMonthEvent, FuelInvoice } from "@/types/database";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** «2026-09» — месяц; всё остальное (в том числе «2026-13» и дата целиком) — нет. */
export function isMonthKey(value: unknown): value is MonthKey {
  return typeof value === "string" && MONTH_RE.test(value);
}

/**
 * Месяц начала аудита (§ 3.2): настройка фирмы (колонка date, «2026-09-01»), иначе месяц
 * первой заправки; нет ни того, ни другого — null.
 */
export function startMonthFrom(
  settings: { audit_start_month?: unknown } | null,
  firstTx: { occurred_local?: unknown } | null,
): MonthKey | null {
  const raw = settings?.audit_start_month;
  const set = typeof raw === "string" ? raw.trim().slice(0, 7) : null;
  if (isMonthKey(set)) return set;
  return typeof firstTx?.occurred_local === "string" ? monthOf(firstTx.occurred_local) : null;
}

/** Заправка окна. Аннулированные тоже приходят: по ним находка узнаёт свой месяц. */
export type MonthTxRow = TotalsInput & { id: string; occurred_local: string; vehicle_id: string | null };

/** Находка окна: поля контракта `MonthInput.findings` и то, по чему определяется её месяц. */
export type MonthFindingRow = Pick<
  FuelAuditFinding,
  | "id" | "rule" | "severity" | "status" | "resolved_gone" | "status_by" | "status_at" | "first_seen_at"
  | "subject_kind" | "transaction_id" | "period_from" | "details"
>;

/** Итог счёта за половину (`fuel_invoices`): одна строка на провайдера и период. */
export type MonthInvoiceRow = Pick<
  FuelInvoice, "id" | "period_from" | "period_to" | "net_total" | "gross_total" | "source" | "statement_id"
>;
/** Слагаемое итога (176): какой документ вошёл в какой итог. */
export type MonthInvoicePartRow = { invoice_id: string; statement_id: string };
/**
 * Документ счёта в журнале файлов — ради даты счёта (срок возражения) и его половины
 * (`period_from/to` документа счёта равны половине, 187): заправка, подтверждённая этим
 * документом, считается в его половине, а не по своей дате.
 */
export type MonthInvoiceDocRow = { id: string; invoice_date: string | null; period_from: string | null; period_to: string | null };

/**
 * Хвост журнала пробега машины по всем локациям компании, без аннулированных (функция базы
 * `fuel_month_odometer_tail`, 250): моменты последнего и первого показания и число показаний,
 * не больше двух. Машина без показаний строки не имеет.
 */
export type MonthOdoRow = { vehicle_id: string; last_at: string; first_at: string; points: number };

export type RawMonthData = {
  months: readonly MonthKey[];
  /** «Сегодня» в поясе фирмы. */
  today: string;
  tz: string;
  /** Месяц начала аудита; null — ни настройки, ни единой заправки. */
  auditStart: MonthKey | null;
  reconcile: boolean;
  txs: readonly MonthTxRow[];
  findings: readonly MonthFindingRow[];
  invoices: readonly MonthInvoiceRow[];
  invoiceParts: readonly MonthInvoicePartRow[];
  invoiceDocs: readonly MonthInvoiceDocRow[];
  events: readonly FuelAuditMonthEvent[];
  /** Хвост журнала пробега машин с заправками: строка на машину, у которой показания есть. */
  odometer: readonly MonthOdoRow[];
};

/**
 * Момент базы (timestamptz) → местное время фирмы в формате `occurred_local`
 * («ГГГГ-ММ-ДДTЧЧ:ММ»). Порог шага «Пробег» сравнивается строкой с местной датой: показание,
 * внесённое 30.09 в 22:30 UTC, в Берлине уже 1 октября, а UTC-строка увела бы его на день назад.
 * Не момент — null.
 */
export function instantToLocal(iso: string, tz: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return new Date(at.getTime() + tzOffsetMinutes(tz, at) * 60000).toISOString().slice(0, 16);
}

const cents = (n: number) => Math.round(Number(n) * 100);

/** Хвост по машине в местном времени фирмы: с порогами месяца он сравнивается строкой. */
function odometerByVehicle(
  rows: readonly MonthOdoRow[],
  tz: string,
): Map<string, { lastAt: string | null; firstAt: string | null; points: number }> {
  return new Map(rows.map((r) => [
    r.vehicle_id,
    { lastAt: instantToLocal(r.last_at, tz), firstAt: instantToLocal(r.first_at, tz), points: Number(r.points) || 0 },
  ]));
}

/**
 * Дата счёта по каждому итогу: самая поздняя среди его документов. Документы итога — его
 * слагаемые (176) и собственный `statement_id` (счета, загруженные до слагаемых). У ручного
 * итога даты нет: срок возражения считать не от чего (§ 3.5).
 */
function invoiceDates(data: Pick<RawMonthData, "invoices" | "invoiceParts" | "invoiceDocs">): Map<string, string> {
  const dateOfDoc = new Map(data.invoiceDocs.map((d) => [d.id, d.invoice_date]));
  const docsOfInvoice = new Map<string, string[]>();
  for (const p of data.invoiceParts) docsOfInvoice.set(p.invoice_id, [...(docsOfInvoice.get(p.invoice_id) ?? []), p.statement_id]);
  const out = new Map<string, string>();
  for (const inv of data.invoices) {
    if (inv.source !== "invoice_pdf") continue;
    const docs = [...(docsOfInvoice.get(inv.id) ?? []), ...(inv.statement_id ? [inv.statement_id] : [])];
    let latest: string | null = null;
    for (const id of docs) {
      const d = dateOfDoc.get(id);
      if (d && (latest === null || d > latest)) latest = d;
    }
    if (latest) out.set(inv.id, latest);
  }
  return out;
}

type HalfRange = { from: string; to: string };

/** Половина по документу счёта: `statement_id` → период документа (равен половине, 187). */
export function docHalves(docs: readonly Pick<MonthInvoiceDocRow, "id" | "period_from" | "period_to">[]): Map<string, HalfRange> {
  const out = new Map<string, HalfRange>();
  for (const d of docs) if (d.period_from && d.period_to) out.set(d.id, { from: d.period_from, to: d.period_to });
  return out;
}

/**
 * Заправки половины. Строка, подтверждённая документом счёта, — в половине ЭТОГО документа:
 * Hoyer дописывает в счёт за 16–31 заправки задним числом из первой половины, и по дате
 * они вставали «лишними» в первую и «не хватало» во второй на одну и ту же сумму (03.11,
 * 122,44 € зеркально). Остальные — по местному дню (`occurred_local`), границы включительно.
 */
export function halfRows<T extends { occurred_local: string; doc_statement_id?: string | null }>(
  rows: readonly T[],
  range: HalfRange,
  byDoc: ReadonlyMap<string, HalfRange> = new Map(),
): T[] {
  return rows.filter((t) => {
    const doc = t.doc_statement_id ? byDoc.get(t.doc_statement_id) : undefined;
    if (doc) return doc.from === range.from && doc.to === range.to;
    const day = t.occurred_local.slice(0, 10);
    return day >= range.from && day <= range.to;
  });
}

/** Итоги счетов половины: период итога совпадает с половиной точно. */
export function halfInvoices<T extends { period_from: string; period_to: string }>(invoices: readonly T[], range: HalfRange): T[] {
  return invoices.filter((i) => i.period_from === range.from && i.period_to === range.to);
}

/**
 * Один итог на половину: итоги нескольких провайдеров складываются, как складываются и строки.
 * Брутто — только если оно есть у каждого итога. Нет итогов — null. Этим же числом пользуется
 * экран месяца: «сходится» на сервере и сумма на экране обязаны быть об одном.
 */
export function halfInvoiceTotal(
  invoices: readonly { net_total: number | string; gross_total: number | string | null }[],
): { net_total: number; gross_total: number | null } | null {
  if (invoices.length === 0) return null;
  return {
    net_total: invoices.reduce((sum, i) => sum + cents(Number(i.net_total)), 0) / 100,
    gross_total: invoices.some((i) => i.gross_total == null)
      ? null
      : invoices.reduce((sum, i) => sum + cents(Number(i.gross_total ?? 0)), 0) / 100,
  };
}

/**
 * Вход `monthSummary` / `monthStatus` по каждому запрошенному месяцу — в порядке запроса,
 * без повторов; строка, не похожая на месяц, пропускается.
 *
 * Что куда относится:
 *   • заправка — по местному времени (`occurred_local`): 30.09 23:50 — сентябрь;
 *   • находка — по `findingMonth`: по заправке — месяц заправки (и аннулированной тоже),
 *     по периоду — `period_from`, «не указан бак» — ни к какому месяцу;
 *   • счёт — по точному совпадению периода с половиной; итоги нескольких провайдеров за
 *     одну половину складываются, как складываются и строки;
 *   • событие журнала — по своему месяцу;
 *   • машины месяца — с привязанной (`resolved` или `override`) неаннулированной заправкой
 *     в этом месяце: ровно те строки, которые правило A9 непривязанными НЕ считает. Последнее
 *     показание у них одно на все месяцы: годится любое более позднее (§ 3.5, шаг 3). А вот
 *     «расход посчитать можно» — своё у каждого месяца: первое показание должно быть сделано
 *     до его конца.
 */
export function buildMonthInputs(data: RawMonthData): MonthInput[] {
  const months = [...new Set(data.months)].filter(isMonthKey);
  const txLocal = new Map(data.txs.map((t) => [t.id, t.occurred_local]));
  const live = data.txs.filter((t) => !t.voided_at);
  const odometer = odometerByVehicle(data.odometer, data.tz);
  const dates = invoiceDates(data);
  const byDoc = docHalves(data.invoiceDocs);

  const findingsByMonth = new Map<MonthKey, MonthInput["findings"][number][]>();
  for (const f of data.findings) {
    const month = findingMonth(f, f.transaction_id ? txLocal.get(f.transaction_id) ?? null : null);
    if (!month) continue;
    const list = findingsByMonth.get(month) ?? [];
    list.push({
      id: f.id, rule: f.rule, severity: f.severity, status: f.status, resolved_gone: f.resolved_gone,
      status_by: f.status_by, status_at: f.status_at, first_seen_at: f.first_seen_at,
    });
    findingsByMonth.set(month, list);
  }

  return months.map((month): MonthInput => {
    const rows = live.filter((t) => monthOf(t.occurred_local) === month);
    const events = data.events.filter((e) => e.month.slice(0, 7) === month);
    const accepted = activeMarks(events).acceptedHalves;

    const halfState = (range: { from: string; to: string }, half: 1 | 2): HalfState => {
      const totals = summarize(halfRows(rows, range, byDoc));
      const invoices = halfInvoices(data.invoices, range);
      const invoice = halfInvoiceTotal(invoices);
      const invoiceDate = invoices.map((i) => dates.get(i.id)).filter((d): d is string => !!d)
        .reduce<string | null>((a, b) => (a === null || b > a ? b : a), null);
      return {
        half,
        hasInvoice: invoice !== null,
        matches: halfMatches(totals, invoice),
        netDiff: reconcile(totals, invoice).netDiff,
        // Пометка «принято» как она лежит в журнале. Действует ли она ещё (то же ли
        // расхождение, что на момент решения), решает `monthSummary` по событию, не по флагу.
        accepted: accepted.has(half),
        invoiceDate,
      };
    };
    const [first, second] = monthHalves(month);

    // Машины шага «Пробег» — по привязанным заправкам ПРОВЕРЯЕМЫХ продуктов: машина, которой
    // за месяц заливали только AdBlue (вне аудита, 12.11), показания не просит и «расход не
    // проверен» не получает.
    const vehicleIds = [...new Set(
      rows.filter((t) => (t.resolution === "resolved" || t.resolution === "override") && isAuditedProduct(t.product))
        .map((t) => t.vehicle_id).filter((id): id is string => !!id),
    )].sort();
    // Начало следующего месяца местным временем: показание раньше него — «до конца месяца».
    const monthEnd = `${addDays(second.to, 1)}T00:00`;
    return {
      month,
      today: data.today,
      // Нет ни настройки, ни заправок — «до начала аудита» сказать не о чем: месяц сам себе начало.
      auditStart: data.auditStart ?? month,
      reconcile: data.reconcile,
      events,
      halves: [halfState(first, 1), halfState(second, 2)],
      txCount: rows.length,
      findings: findingsByMonth.get(month) ?? [],
      vehicles: vehicleIds.map((id) => {
        const o = odometer.get(id);
        return {
          id,
          lastOdometerAt: o?.lastAt ?? null,
          hasTwoPoints: !!o && o.points >= 2 && o.firstAt !== null && o.firstAt < monthEnd,
        };
      }),
    };
  });
}
