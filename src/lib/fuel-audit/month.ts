// src/lib/fuel-audit/month.ts — чистая логика месяца аудита топлива (спек § 3.1, 3.4, 3.5).
// Без клиентов Supabase и Date.now(): «сегодня» приходит параметром (дата в поясе фирмы).
import { addDays, daysInMonth } from "./period";
import type {
  FuelAuditFinding, FuelAuditFindingStatus, FuelAuditMonthEvent, FuelAuditSeverity,
} from "@/types/database";

export type MonthKey = string; // "2026-09"
export type FindingVerdict = "open" | "ok" | "wrong_vehicle" | "violation";

/** Старые значения `checked` и `explained` читаются как `ok`. */
export function normalizeStatus(s: FuelAuditFindingStatus): FindingVerdict {
  return s === "checked" || s === "explained" ? "ok" : s;
}

/**
 * Чьё имя стоит под событием журнала месяца: имя из команды → имя, которое база записала в
 * событие при вставке (`details.actor_name`, триггер 250) → null. Журнал живёт 10 лет, люди
 * уходят: второй шаг сохраняет подпись и после ухода из команды, и после удаления аккаунта
 * (`actor_id` тогда гаснет). null — подписи взять неоткуда: экран пишет «бывший сотрудник».
 * Одно правило для «закрыл», «вывел из аудита», «принял расхождение» и ленты журнала.
 */
export function eventActorName(
  event: Pick<FuelAuditMonthEvent, "actor_id" | "details"> | null | undefined,
  names: ReadonlyMap<string, string>,
): string | null {
  if (!event) return null;
  const member = event.actor_id ? names.get(event.actor_id)?.trim() : "";
  if (member) return member;
  const stored = event.details?.actor_name;
  return typeof stored === "string" && stored.trim() ? stored.trim() : null;
}

/** Месяц заправки — по первым 7 символам локального времени («2026-09-30T23:50»). */
export function monthOf(occurredLocal: string): MonthKey {
  return occurredLocal.slice(0, 7);
}

function parseMonth(m: MonthKey): [number, number] {
  const [y, mo] = m.split("-").map(Number);
  return [y, mo];
}

function lastDayOf(m: MonthKey): string {
  const [y, mo] = parseMonth(m);
  return `${m}-${String(daysInMonth(y, mo)).padStart(2, "0")}`;
}

/** Две половины счёта Hoyer: 1–15 и 16–конец месяца. */
export function monthHalves(m: MonthKey): [{ from: string; to: string }, { from: string; to: string }] {
  return [{ from: `${m}-01`, to: `${m}-15` }, { from: `${m}-16`, to: lastDayOf(m) }];
}

/** Находка настройки «не указан бак»: period_from заполнен, но к месяцу она не относится. */
export function isSetupNoTank(f: { details: Record<string, unknown> }): boolean {
  return f.details?.reason === "no_tank";
}

/**
 * Месяц находки (§ 3.1): по заправке — месяц её местного времени, по периоду — `period_from`,
 * «не указан бак» — ни к какому месяцу. Заправки у находки может уже не быть (файл откатили —
 * внешний ключ погасил ссылку) либо она не прочиталась: тогда месяц берётся из `period_from`
 * находки — он лежит в месяце заправки. Одно правило для загрузчика месяца, решения у находки
 * и выгрузки: иначе находка удалённой заправки выпадала бы из счётчика, а решить её было можно.
 */
export function findingMonth(
  f: Pick<FuelAuditFinding, "subject_kind" | "period_from" | "details">,
  txOccurredLocal: string | null,
): MonthKey | null {
  if (isSetupNoTank(f)) return null;
  if (f.subject_kind === "transaction" && txOccurredLocal) return monthOf(txOccurredLocal);
  return f.period_from ? f.period_from.slice(0, 7) : null;
}

export type MonthMarks = {
  excludedVehicles: Map<string, FuelAuditMonthEvent>;
  acceptedHalves: Map<1 | 2, FuelAuditMonthEvent>;
  lastClose: FuelAuditMonthEvent | null;
  lastCloseOrReopen: FuelAuditMonthEvent | null;
  everClosed: boolean;
};

/** По времени; при равном времени — порядок прихода (сортировка в JS устойчивая). */
function byTime(events: readonly FuelAuditMonthEvent[]): FuelAuditMonthEvent[] {
  return [...events].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/**
 * Второе `closed` с `details.collected = true` — «итог собран» у месяца, закрытого до появления
 * замороженного итога. Это не закрытие: момент закрытия и статус месяца оно не двигает.
 */
export function isCollectedClose(e: { kind: string; details?: unknown }): boolean {
  if (e.kind !== "closed") return false;
  const d = e.details;
  return typeof d === "object" && d !== null && (d as { collected?: unknown }).collected === true;
}

/** Действующие пометки: у каждой пары (машина / половина) решает последнее событие. */
export function activeMarks(events: readonly FuelAuditMonthEvent[]): MonthMarks {
  const excludedVehicles = new Map<string, FuelAuditMonthEvent>();
  const acceptedHalves = new Map<1 | 2, FuelAuditMonthEvent>();
  let lastClose: FuelAuditMonthEvent | null = null;
  let lastCloseOrReopen: FuelAuditMonthEvent | null = null;
  let everClosed = false;
  for (const e of byTime(events)) {
    if (isCollectedClose(e)) continue;
    switch (e.kind) {
      case "vehicle_excluded": if (e.vehicle_id) excludedVehicles.set(e.vehicle_id, e); break;
      case "vehicle_included": if (e.vehicle_id) excludedVehicles.delete(e.vehicle_id); break;
      case "half_accepted": if (e.half) acceptedHalves.set(e.half, e); break;
      case "half_unaccepted": if (e.half) acceptedHalves.delete(e.half); break;
      case "closed": lastClose = e; lastCloseOrReopen = e; everClosed = true; break;
      case "reopened": lastCloseOrReopen = e; break;
    }
  }
  return { excludedVehicles, acceptedHalves, lastClose, lastCloseOrReopen, everClosed };
}

export type HalfState = {
  half: 1 | 2; hasInvoice: boolean; matches: boolean; netDiff: number | null;
  accepted: boolean; invoiceDate: string | null;
};

export type MonthInput = {
  month: MonthKey; today: string; auditStart: MonthKey; reconcile: boolean;
  events: readonly FuelAuditMonthEvent[];
  halves: [HalfState, HalfState];
  txCount: number;
  /**
   * Только находки этого месяца, включая `resolved_gone` и `info`: по месяцу их отбирает
   * вызывающий (загрузчик, по `findingMonth`), `monthSummary` по месяцу не фильтрует.
   * «Нет заправок» (`empty`) значит, что находок нет вообще.
   */
  findings: readonly {
    id: string; rule: string; severity: FuelAuditSeverity; status: FuelAuditFindingStatus;
    resolved_gone: boolean; status_by: string | null; status_at: string | null; first_seen_at: string;
  }[];
  /**
   * Машины с привязанными заправками в месяце. `lastOdometerAt` — последнее неаннулированное
   * показание в ЛОКАЛЬНОМ времени фирмы, в том же формате, что `occurred_local`
   * («ГГГГ-ММ-ДДTЧЧ:ММ…»), но не UTC-момент с «Z». Сравнение с порогом конца месяца — строковое.
   * `hasTwoPoints` — расход ЭТОГО месяца посчитать можно: у машины не меньше двух
   * неаннулированных показаний, и первое из них сделано до конца месяца (два показания,
   * оба позже месяца, расход месяца не дают).
   */
  vehicles: readonly { id: string; lastOdometerAt: string | null; hasTwoPoints: boolean }[];
};

export type MonthSummary = {
  step1: number; step2: number; step3: number; step4: number; left: number;
  lateSoft: number; noConsumption: number; waitingInvoice: boolean;
};

const cents = (n: number) => Math.round(n * 100);

/**
 * Принятие половины действует, пока расхождение то же, что на момент решения:
 * у счёта — тот же net_diff, без счёта — пока его и нет (`no_invoice: true`).
 * Действующее принятие берём из событий, а не из флага `HalfState.accepted`:
 * флаг не знает про снимок расхождения.
 */
function acceptanceHolds(ev: FuelAuditMonthEvent | undefined, h: HalfState): boolean {
  if (!ev) return false;
  if (!h.hasInvoice) return ev.details?.no_invoice === true;
  if (ev.details?.no_invoice === true) return false;
  const snap = ev.details?.net_diff;
  return typeof snap === "number" && h.netDiff != null && cents(snap) === cents(h.netDiff);
}

/**
 * Половины, которые держат шаг 1: счёта нет либо он не сходится, и действующего принятия нет.
 * Фирма счета не сверяет — пусто. Одно правило для счётчика и для причины «открыт снова».
 */
export function blockingHalves(input: Pick<MonthInput, "reconcile" | "halves" | "events">, marks = activeMarks(input.events)): HalfState[] {
  if (!input.reconcile) return [];
  return input.halves.filter((h) => (!h.hasInvoice || !h.matches) && !acceptanceHolds(marks.acceptedHalves.get(h.half), h));
}

/**
 * «После закрытия появилось» (§ 3.5, шаг 4; решение владельца 11): мягкая находка, которую
 * система открыла уже после последнего закрытия месяца (`status_by` пуст, а `first_seen_at`
 * или `status_at` позже закрытия). В «осталось N» она не идёт и месяц не открывает. Жёсткая
 * сюда не попадает никогда, как и находка, решение по которой вернул человек.
 * Одно правило на счётчик и на экран (`splitForMonth`): статус и «ушла ли находка» вызывающий
 * проверяет сам. `lastCloseAt` — `lateSoftCutoff`: момент закрытия, пока месяц закрыт СЕЙЧАС.
 */
export function isLateSoft(
  f: { severity: string; status_by: string | null; status_at: string | null; first_seen_at: string },
  lastCloseAt: string | null,
): boolean {
  if (lastCloseAt == null || f.severity !== "soft" || f.status_by !== null) return false;
  const closed = Date.parse(lastCloseAt);
  return Date.parse(f.first_seen_at) > closed || (f.status_at != null && Date.parse(f.status_at) > closed);
}

/**
 * От какого момента мягкая находка считается «появившейся после закрытия»: время последнего
 * `closed`, но только пока месяц закрыт СЕЙЧАС (последнее из closed / reopened — `closed`).
 * Открытый снова месяц льгот не даёт: его мягкие находки идут в «осталось N» — иначе человек
 * закрыл бы его с «осталось 0», а после закрытия та же находка вернулась бы в счёт и месяц
 * тут же показал бы «открыт снова · осталось 1». Один источник для счётчика и экрана.
 */
export function lateSoftCutoff(marks: Pick<MonthMarks, "lastClose" | "lastCloseOrReopen">): string | null {
  return marks.lastCloseOrReopen?.kind === "closed" ? marks.lastClose?.created_at ?? null : null;
}

export function monthSummary(input: MonthInput): MonthSummary {
  const marks = activeMarks(input.events);
  const lastDay = lastDayOf(input.month);

  // Шаг 1 — счета.
  const blocking = blockingHalves(input, marks);
  const step1 = blocking.length;
  const waitingInvoice = blocking.some((h) => !h.hasInvoice);

  // Шаг 2 — привязка (A9). Шаг 4 — остальные hard/soft.
  const lastCloseAt = lateSoftCutoff(marks);
  let step2 = 0, step4 = 0, lateSoft = 0;
  for (const f of input.findings) {
    if (f.resolved_gone || normalizeStatus(f.status) !== "open") continue;
    // A9 «до начала журнала» и FLEX — спокойная строка (`info`, №601, №602): в счёт не идут.
    if (f.rule === "A9") { if (f.severity !== "info") step2++; continue; }
    if (f.severity === "info") continue;
    if (isLateSoft(f, lastCloseAt)) lateSoft++; else step4++;
  }

  // Шаг 3 — пробег: нужно показание не раньше чем за 7 дней до конца месяца.
  const threshold = addDays(lastDay, -7);
  let step3 = 0, noConsumption = 0;
  for (const v of input.vehicles) {
    if (marks.excludedVehicles.has(v.id)) continue;
    if (v.lastOdometerAt == null || v.lastOdometerAt < threshold) step3++;
    if (!v.hasTwoPoints) noConsumption++;
  }

  return { step1, step2, step3, step4, left: step1 + step2 + step3 + step4, lateSoft, noConsumption, waitingInvoice };
}

export type MonthStatusKind = "before_start" | "running" | "reopened" | "closed" | "empty"
  | "waiting_invoice" | "in_work" | "ready";

/** Таблица § 3.4: условия по порядку, первое подошедшее побеждает. */
export function monthStatus(input: MonthInput, summary: MonthSummary): MonthStatusKind {
  if (input.month < input.auditStart) return "before_start";
  if (input.today <= lastDayOf(input.month)) return "running";
  const marks = activeMarks(input.events);
  if (marks.everClosed) {
    if (marks.lastCloseOrReopen?.kind === "reopened" || summary.left > 0) return "reopened";
    return "closed";
  }
  if (input.txCount === 0 && input.findings.length === 0 && !input.halves.some((h) => h.hasInvoice)) return "empty";
  if (summary.waitingInvoice) return "waiting_invoice";
  return summary.left > 0 ? "in_work" : "ready";
}

/** Срок возражения по счёту Hoyer: самая поздняя дата счёта + 30 дней. */
export function objectionDeadline(halves: readonly HalfState[]): string | null {
  const dates = halves.map((h) => h.invoiceDate).filter((d): d is string => !!d);
  if (dates.length === 0) return null;
  return addDays(dates.reduce((a, b) => (a > b ? a : b)), 30);
}

/** Месяцы от новых к старым, обе границы включительно. */
export function monthRange(first: MonthKey, last: MonthKey): MonthKey[] {
  const [lo, hi] = first <= last ? [first, last] : [last, first];
  const out: MonthKey[] = [];
  let [y, m] = parseMonth(hi);
  const [ly, lm] = parseMonth(lo);
  while (y > ly || (y === ly && m >= lm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (--m === 0) { m = 12; y--; }
  }
  return out;
}

/** Итог на момент закрытия — details события closed, спек § 3.3. */
export type MonthCloseDetails = { excluded: number; no_consumption: number; accepted_halves: number };
