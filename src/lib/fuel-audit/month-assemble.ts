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
import { halfMatches, reconcile, summarize, type TotalsInput } from "./totals";
import type { FuelAuditFinding, FuelAuditMonthEvent, FuelInvoice } from "@/types/database";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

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
/** Документ счёта в журнале файлов — ради даты счёта (срок возражения). */
export type MonthInvoiceDocRow = { id: string; invoice_date: string | null };

/**
 * Неаннулированная точка пробега. `organization_id` — локация, в журнале которой точка лежит
 * (у машины депо — депо, после переезда — прежняя локация); на раскладку не влияет.
 */
export type MonthOdoRow = { vehicle_id: string; organization_id: string; recorded_at: string };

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
  /**
   * Точки пробега машин с заправками, уже без аннулированных. Не обязательно все: достаточно
   * двух самых поздних на машину — нужны момент последней и «есть ли вторая».
   */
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

/** Последняя точка и «есть ли две» по каждой машине. */
function odometerByVehicle(points: readonly MonthOdoRow[], tz: string): Map<string, { lastAt: string | null; count: number }> {
  const acc = new Map<string, { lastMs: number; lastIso: string; count: number }>();
  for (const p of points) {
    const ms = Date.parse(p.recorded_at);
    if (Number.isNaN(ms)) continue;
    const cur = acc.get(p.vehicle_id);
    if (!cur) acc.set(p.vehicle_id, { lastMs: ms, lastIso: p.recorded_at, count: 1 });
    else {
      cur.count += 1;
      if (ms > cur.lastMs) { cur.lastMs = ms; cur.lastIso = p.recorded_at; }
    }
  }
  return new Map([...acc].map(([id, v]) => [id, { lastAt: instantToLocal(v.lastIso, tz), count: v.count }]));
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
 *   • машины месяца — с привязанной неаннулированной заправкой в этом месяце. Последнее
 *     показание у них одно на все месяцы: годится любое более позднее (§ 3.5, шаг 3).
 */
export function buildMonthInputs(data: RawMonthData): MonthInput[] {
  const months = [...new Set(data.months)].filter((m) => MONTH_RE.test(m));
  const txLocal = new Map(data.txs.map((t) => [t.id, t.occurred_local]));
  const live = data.txs.filter((t) => !t.voided_at);
  const odometer = odometerByVehicle(data.odometer, data.tz);
  const dates = invoiceDates(data);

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
      const totals = summarize(rows.filter((t) => {
        const day = t.occurred_local.slice(0, 10);
        return day >= range.from && day <= range.to;
      }));
      const invoices = data.invoices.filter((i) => i.period_from === range.from && i.period_to === range.to);
      const invoice = invoices.length === 0 ? null : {
        net_total: invoices.reduce((sum, i) => sum + cents(i.net_total), 0) / 100,
        gross_total: invoices.some((i) => i.gross_total == null)
          ? null
          : invoices.reduce((sum, i) => sum + cents(i.gross_total ?? 0), 0) / 100,
      };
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

    const vehicleIds = [...new Set(rows.map((t) => t.vehicle_id).filter((id): id is string => !!id))].sort();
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
        return { id, lastOdometerAt: o?.lastAt ?? null, hasTwoPoints: (o?.count ?? 0) >= 2 };
      }),
    };
  });
}
