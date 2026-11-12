// src/lib/fuel-audit/month-text.ts — слова списка месяцев аудита топлива (спек § 3.4, § 4.2).
// Чистые функции: статус и причина превращаются в ключи и текст локали, порядок строк — тут же.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { activeMarks, isCollectedClose, type MonthKey, type MonthStatusKind } from "./month";
import type { MonthView } from "./month-server";
import type { FuelAuditMonthEvent } from "@/types/database";

const STATUS_KEY: Record<MonthStatusKind, string> = {
  before_start: "fuelStBeforeStart",
  running: "fuelStRunning",
  reopened: "fuelStReopened",
  closed: "fuelStClosed",
  empty: "fuelStEmpty",
  waiting_invoice: "fuelStWaitingInvoice",
  in_work: "fuelStInWork",
  ready: "fuelStReady",
};

/** Ключ словаря для статуса словами. */
export function statusLabelKey(kind: MonthStatusKind): string {
  return STATUS_KEY[kind];
}

export { monthLabel } from "./month-label";

/**
 * Месяцы старше `olderThan` (и не раньше `from`, если задан), где последнее из closed/reopened —
 * `reopened`: закрывали, потом открыли снова, и месяц ждёт работы. От новых к старым.
 * Лёгкая замена загрузчику для месяцев за окном списка: счётчика «осталось N» тут нет.
 */
export function reopenedBefore(
  events: readonly FuelAuditMonthEvent[],
  olderThan: MonthKey,
  from: MonthKey | null = null,
): MonthKey[] {
  const byMonth = new Map<MonthKey, FuelAuditMonthEvent[]>();
  for (const e of events) {
    const m = e.month.slice(0, 7);
    if (m >= olderThan || (from && m < from)) continue;
    byMonth.set(m, [...(byMonth.get(m) ?? []), e]);
  }
  return [...byMonth.entries()]
    .filter(([, evs]) => activeMarks(evs).lastCloseOrReopen?.kind === "reopened")
    .map(([m]) => m)
    .sort()
    .reverse();
}

/** Строка журнала без `details`: вместо них — только признак позднего сбора (`details->collected`). */
export type LightJournalRow = Omit<FuelAuditMonthEvent, "details"> & { collected: unknown };

/**
 * Лёгкая выборка журнала → события для `reopenedBefore`. Списку месяцев из `details` нужен один
 * признак — «итог собран позже» (`isCollectedClose`), а снимки итога весят килобайты на месяц:
 * читать их ради списка незачем. Признак — только честное `true`, как у пересчёта
 * (month-reopen-server.ts).
 */
export function lightJournalEvents(rows: readonly LightJournalRow[]): FuelAuditMonthEvent[] {
  return rows.map(({ collected, ...e }) => ({ ...e, details: collected === true ? { collected: true } : {} }));
}

/** Статусы, в которых от человека ждут действия: у строки кнопка «Продолжить». */
export function needsAction(kind: MonthStatusKind): boolean {
  return kind === "reopened" || kind === "in_work" || kind === "ready" || kind === "waiting_invoice";
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Строка журнала у `closed`: заголовок («Закрыт» или «Итог собран» у позднего сбора) и под ним
 * счётчики закрытия и примечание человека отдельной строкой. Пустое примечание строки не даёт.
 */
export function closedEventText(locale: Locale, e: Pick<FuelAuditMonthEvent, "kind" | "reason" | "details">): { title: string; extra: string | null } {
  const d = e.details ?? {};
  const counters = [
    num(d.excluded) > 0 ? tFormat(locale, "fuelJournalClosedExcluded", { n: String(num(d.excluded)) }) : null,
    num(d.no_consumption) > 0 ? tFormat(locale, "fuelJournalClosedNoConsumption", { n: String(num(d.no_consumption)) }) : null,
    num(d.accepted_halves) > 0 ? tFormat(locale, "fuelJournalClosedAccepted", { n: String(num(d.accepted_halves)) }) : null,
  ].filter((p): p is string => p !== null).join(" · ");
  const note = (e.reason ?? "").trim();
  return {
    title: t(locale, isCollectedClose(e) ? "fuelJournalSummaryCollected" : "fuelJournalClosed"),
    extra: [counters, note].filter((p) => p !== "").join("\n") || null,
  };
}

/** Причина «открыт снова» словами. Нет события — защитный общий текст (§ 3.4, строка 3). */
export function reopenReasonText(
  locale: Locale,
  ev: Pick<FuelAuditMonthEvent, "reason_code" | "reason" | "details"> | null,
): string {
  if (!ev) return t(locale, "fuelReopenGeneric");
  const d = ev.details ?? {};
  switch (ev.reason_code) {
    case "new_invoice": {
      const doc = typeof d.doc_no === "string" && d.doc_no ? d.doc_no : null;
      return doc ? tFormat(locale, "fuelReopenNewInvoice", { doc }) : t(locale, "fuelReopenNewInvoicePlain");
    }
    case "new_statement":
      return t(locale, "fuelReopenNewStatement");
    case "file_rolled_back":
      return t(locale, "fuelReopenFileRolledBack");
    case "invoice_total_changed":
      return t(locale, "fuelReopenInvoiceChanged");
    case "new_hard_findings":
      return tFormat(locale, "fuelReopenHardFindings", { count: String(Number(d.count) || 0) });
    case "odometer_missing":
      return t(locale, "fuelReopenOdometer");
    // Общий системный код: остались хвосты без более точной причины (одни мягкие находки).
    case "leftovers":
      return t(locale, "fuelReopenGeneric");
    case "verdict_returned":
      return ev.reason ? `${t(locale, "fuelReopenVerdictReturned")}: ${ev.reason}` : t(locale, "fuelReopenVerdictReturned");
    case "manual":
      return ev.reason || t(locale, "fuelReopenGeneric");
    default:
      return ev.reason || t(locale, "fuelReopenGeneric");
  }
}

// ── Лента журнала месяца: общая для экрана (month-journal.tsx) и PDF итога ─────────

/** Коды причины, которые пишет человек; всё остальное у `reopened` без автора — система. */
const HUMAN_CODES: readonly string[] = ["manual", "verdict_returned"];

/** Событие записала система: «открыт снова» без автора и с системным кодом причины. */
export function isSystemEvent(e: Pick<FuelAuditMonthEvent, "kind" | "actor_id" | "reason_code">): boolean {
  return e.kind === "reopened" && e.actor_id === null && !HUMAN_CODES.includes(e.reason_code);
}

/**
 * События по времени, без повторов: подряд идущие одинаковые системные (тот же вид и тот же
 * код причины) схлопнуты в первое. События людей не схлопываются никогда — каждое из них
 * чьё-то действие с подписью.
 */
export function collapseSystemRepeats<T extends Pick<FuelAuditMonthEvent, "kind" | "actor_id" | "reason_code" | "created_at">>(
  events: readonly T[],
): T[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const out: T[] = [];
  for (const e of sorted) {
    const prev = out[out.length - 1];
    if (prev && isSystemEvent(e) && isSystemEvent(prev) && prev.kind === e.kind && prev.reason_code === e.reason_code) continue;
    out.push(e);
  }
  return out;
}

/**
 * Строка ленты журнала словами: заголовок и под ним подробность (причина, счётчики закрытия)
 * или null. `plates` — нынешние номера машин на случай события без номера в `details`.
 * Экран и PDF итога зовут одну функцию: слова журнала в них не расходятся.
 */
export function journalEventText(
  locale: Locale,
  e: FuelAuditMonthEvent,
  plates: ReadonlyMap<string, string>,
): { title: string; extra: string | null } {
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const halfLabel = () => {
    const month = e.month.slice(0, 7);
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    return e.half === 1 ? `${day(`${month}-01`)} – ${day(`${month}-15`)}` : `${day(`${month}-16`)} – ${day(`${month}-${last}`)}`;
  };
  const plateOf = () =>
    (typeof e.details?.plate === "string" && e.details.plate) || (e.vehicle_id ? plates.get(e.vehicle_id) : "") || t(locale, "vehicle");
  switch (e.kind) {
    case "closed":
      return closedEventText(locale, e);
    case "reopened":
      return { title: t(locale, "fuelJournalReopened"), extra: reopenReasonText(locale, e) };
    case "vehicle_excluded":
      return { title: tFormat(locale, "fuelJournalExcluded", { plate: plateOf() }), extra: e.reason || null };
    case "vehicle_included":
      return { title: tFormat(locale, "fuelJournalIncluded", { plate: plateOf() }), extra: null };
    case "half_accepted":
      return {
        title: tFormat(locale, e.details?.no_invoice === true ? "fuelJournalNoInvoice" : "fuelJournalAccepted", { period: halfLabel() }),
        extra: e.reason || null,
      };
    case "half_unaccepted":
      return { title: tFormat(locale, "fuelJournalUnaccepted", { period: halfLabel() }), extra: null };
    default:
      return { title: t(locale, "fuelJournalOther"), extra: e.reason || null };
  }
}

function group(kind: MonthStatusKind): number {
  if (needsAction(kind)) return 0;
  if (kind === "running") return 1;
  return 2;
}

/** Порядок § 4.2: что требует действия, затем идущий месяц, затем остальное; внутри — новые выше. */
export function sortMonths<T extends Pick<MonthView, "month" | "status">>(views: readonly T[]): T[] {
  return [...views].sort((a, b) => group(a.status) - group(b.status) || (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));
}
