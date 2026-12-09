// src/lib/fuel-audit/finding-details.ts — «Подробнее» в карточке находки аудита и пачки
// «Указать машину» (спек 2026-10-06, часть B: B1, B3 и решение прогулки 4).
//
// Только чистая часть: кто держал карту и кто ездил на машине в период находки, какие
// заправки к ней относятся, как узнать пачку ручной привязки для «Отменить». Чтение базы —
// в finding-details-server.ts; здесь ни одного запроса, поэтому всё под тестом.
//
// Почему держатели считаются здесь, а не берутся из строки заправки. У строки есть
// `employee_id` — держатель НА ДЕНЬ заправки, и только когда карта в учёте. Находке «заправки
// без привязки» нужен ответ на другой вопрос: карта в эти полмесяца была ни за кем —
// а у кого она была до и после? Ответ на него дают только журнал передач и его даты.
import { localToUtcIso } from "./normalize";
import { addDays } from "./period";
import { isAuditedProduct } from "./audited";
import type { FuelProduct, FuelTransactionResolution } from "@/types/database";
import { a9KindOfFinding, type A9Kind } from "./a9-kind";

// ── Заметка ручной привязки ──────────────────────────────────────────────────

/**
 * Заметка «Указать машину» без своих слов. Хранится КЛЮЧОМ, а не фразой (решение прогулки 4):
 * в базе лежит на 10 лет (HGB), а читают её на шести языках — русская фраза в немецком
 * экране осталась бы русской навсегда, как пометка миграции 151 в истории карты.
 */
export const AUDIT_ASSIGNED_NOTE = "audit:assigned";

/** Ключ словаря для служебной заметки привязки; своя заметка человека — `null`. */
export function overrideNoteKey(note: string | null | undefined): string | null {
  return note === AUDIT_ASSIGNED_NOTE ? "fuelOverrideNoteAssigned" : null;
}

/** Заметка привязки для показа: служебный ключ — подписью на языке экрана, своя — как есть. */
export function overrideNoteText(note: string | null | undefined, t: (key: string) => string): string {
  const key = overrideNoteKey(note);
  return key ? t(key) : (note ?? "");
}

// ── Окно находки ─────────────────────────────────────────────────────────────

export type FindingSubject = {
  rule: string;
  subject_kind: string;
  transaction_id: string | null;
  vehicle_id: string | null;
  card_id: string | null;
  period_from: string | null;
  period_to: string | null;
  details: Record<string, string | number> | null;
};

/**
 * Даты, за которые находка говорит. У построчной — день самой заправки (его знает только
 * строка, поэтому `txDay` подаёт вызывающий), у периодных — их период включительно.
 */
export function findingWindow(f: FindingSubject, txDay: string | null = null): { from: string; to: string } | null {
  if (f.subject_kind === "transaction") return txDay ? { from: txDay, to: txDay } : null;
  if (!f.period_from || !f.period_to) return null;
  return { from: f.period_from, to: f.period_to };
}

/** Номер карты без пробелов и регистра — та же нормализация, что у ключа правила A9 (rules.ts). */
export function cardKeyOf(number: string | null | undefined): string {
  return (number ?? "").replace(/\s+/g, "").toLowerCase();
}

const UNRESOLVED: readonly FuelTransactionResolution[] = ["no_card", "no_holder", "no_vehicle"];

/** Привязка, которая делает строку частью находки A9: не привязанная — или привязанная руками. */
export function isA9Resolution(r: FuelTransactionResolution): boolean {
  return UNRESOLVED.includes(r) || r === "override";
}

export type DetailTxRow = {
  id: string;
  /** Продукт: заправки AdBlue в замечание «без привязки» не входят (12.11). */
  product: FuelProduct;
  card_id: string | null;
  card_number_raw: string;
  vehicle_id: string | null;
  resolution: FuelTransactionResolution;
  occurred_local: string;
};

/**
 * Какие строки окна относятся к находке. Выборку по окну и карте/машине делает база; здесь —
 * правило, которое база не выразит: у A9 это непривязанные строки карты ПЛЮС уже привязанные
 * руками (иначе после «Указать машину» блок опустел бы, а отмене нечего было бы показать);
 * карта узнаётся по номеру, потому что у «карты не в учёте» `card_id` пуст.
 */
export function rowsOfFinding<T extends DetailTxRow>(f: FindingSubject, rows: readonly T[], kindOf?: (r: T) => A9Kind): T[] {
  if (f.subject_kind === "transaction") return rows.filter((r) => r.id === f.transaction_id);
  const window = findingWindow(f);
  if (!window) return [];
  const inWindow = (r: T) => {
    const day = r.occurred_local.slice(0, 10);
    return day >= window.from && day <= window.to;
  };
  if (f.subject_kind === "vehicle_period") {
    return f.vehicle_id ? rows.filter((r) => r.vehicle_id === f.vehicle_id && inWindow(r)) : [];
  }
  const number = cardKeyOf(typeof f.details?.card === "string" ? f.details.card : String(f.details?.card ?? ""));
  const sameCard = (r: T) =>
    (f.card_id !== null && r.card_id === f.card_id) || (number !== "" && cardKeyOf(r.card_number_raw) === number);
  // У A9 — только то, что аудит проверяет: AdBlue вне аудита (12.11), и «Указать машину»
  // группы не должно задевать заправки AdBlue той же карты.
  // С 08.12 у одной карты бывает до трёх A9 — «до начала журнала», «FLEX» и настоящая
  // (решения №601, №602): `kindOf` отбирает строки своего вида, иначе «Указать машину»
  // спокойной строки привязала бы и строки настоящей дыры.
  const kind = f.rule === "A9" && kindOf ? a9KindOfFinding(f.details) : null;
  return rows.filter((r) => sameCard(r) && inWindow(r)
    && (f.rule !== "A9" || (isA9Resolution(r.resolution) && isAuditedProduct(r.product)))
    && (kind === null || (kindOf as (r: T) => A9Kind)(r) === kind));
}

/**
 * Строки находки A9 для экрана и для действий. `shown` — все непривязанные заправки карты за
 * полумесяц с видом: находки до 08.12 вида не знают, и отсев по виду молча опустошал блок
 * «Подробнее» и хронологию (Sigma, 09.12, решение №625). `own` — строки своего вида, а если их
 * не осталось (старая находка, журнал поправлен задним числом) — все строки карты.
 */
export function a9RowSets<T extends DetailTxRow>(f: FindingSubject, rows: readonly T[], kindOf: (r: T) => A9Kind): { own: T[]; shown: (T & { a9Kind: A9Kind })[] } {
  const all = rowsOfFinding(f, rows);
  const mine = rowsOfFinding(f, rows, kindOf);
  return { own: mine.length > 0 ? mine : all, shown: all.map((r) => ({ ...r, a9Kind: kindOf(r) })) };
}

// ── Кто держал карту ─────────────────────────────────────────────────────────

export type HandoverRow = {
  action: "issued" | "returned";
  employee_id: string | null;
  occurred_on: string;
  created_at: string;
};

/**
 * Отрезок держания карты: с `from` включительно до `until` — дня следующей записи журнала
 * (возврат или передача другому), в который держатель уже другой. `from = null` — «с начала
 * журнала» (первая запись — возврат: значит, карта была у него и раньше), `until = null` —
 * держит до сих пор.
 */
export type HoldingSegment = { employeeId: string; from: string | null; until: string | null };

/**
 * Журнал ОДНОЙ карты → отрезки держания. Правила те же, что у резолвера (`holderAt` в
 * resolve.ts, решения 14 и 17): передача датой D действует с 00:00 D, в один день побеждает
 * созданная последней, до первой записи держатель — сотрудник первой записи, если она возврат.
 * Разойдись они — «Подробнее» называло бы держателя, которого привязка заправок не видит.
 */
export function holdingSegments(handovers: readonly HandoverRow[]): HoldingSegment[] {
  const rows = [...handovers].sort(
    (a, b) => a.occurred_on.localeCompare(b.occurred_on) || Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const out: HoldingSegment[] = [];
  let open: HoldingSegment | null = null;
  if (rows[0]?.action === "returned" && rows[0].employee_id) {
    open = { employeeId: rows[0].employee_id, from: null, until: null };
  }
  for (const r of rows) {
    // Повторная выдача тому же человеку — продолжение держания, а не новый отрезок.
    if (open && r.action === "issued" && r.employee_id === open.employeeId) continue;
    if (open) {
      open.until = r.occurred_on;
      // Выдал и забрал в один день — по правилу «побеждает последняя» держателя в этот день нет.
      if (open.from === null || open.from < open.until) out.push(open);
      open = null;
    }
    if (r.action === "issued" && r.employee_id) open = { employeeId: r.employee_id, from: r.occurred_on, until: null };
  }
  if (open) out.push(open);
  return out;
}

export type PeriodHolders = {
  /** Кто держал карту хотя бы день периода. */
  during: HoldingSegment[];
  /** Пусто в периоде — последний держатель до него… */
  before: HoldingSegment | null;
  /** …и первый после. */
  after: HoldingSegment | null;
};

/**
 * Держатели карты в период `[from, to]` (даты включительно). Если в периоде карта ни за кем
 * не числилась — последний держатель до и первый после: по ним видно, у кого искать
 * («вернул 31.08, следующему выдали 18.09» — значит, полмесяца карта лежала на базе или
 * журнал отстал).
 */
export function holdersForPeriod(segments: readonly HoldingSegment[], from: string, to: string): PeriodHolders {
  const during = segments.filter((s) => (s.from === null || s.from <= to) && (s.until === null || s.until > from));
  if (during.length > 0) return { during, before: null, after: null };
  const before = segments
    .filter((s) => s.until !== null && s.until <= from)
    .sort((a, b) => (b.until as string).localeCompare(a.until as string))[0] ?? null;
  const after = segments
    .filter((s) => s.from !== null && s.from > to)
    .sort((a, b) => (a.from as string).localeCompare(b.from as string))[0] ?? null;
  return { during, before, after };
}

// ── Кто на какой машине ──────────────────────────────────────────────────────

export type AssignmentRow = {
  employee_id: string;
  vehicle_id: string;
  assigned_at: string;
  released_at: string | null;
  start_known: boolean;
};

/**
 * Закрепления, пересекающие окно моментов `[fromAt, toAt)`. Правило границ — как у резолвера
 * (`vehicleAt`): `start_known = false` действует «с начала времён», конец не включается.
 * Порядок — по началу закрепления, чтобы «сначала эта машина, потом та» читалось как было.
 */
export function overlappingAssignments(
  assignments: readonly AssignmentRow[],
  match: { employeeId?: string; vehicleId?: string },
  fromAt: string,
  toAt: string,
): AssignmentRow[] {
  const a0 = Date.parse(fromAt);
  const b0 = Date.parse(toAt);
  return assignments
    .filter(
      (a) =>
        (match.employeeId === undefined || a.employee_id === match.employeeId) &&
        (match.vehicleId === undefined || a.vehicle_id === match.vehicleId) &&
        (!a.start_known || Date.parse(a.assigned_at) < b0) &&
        (a.released_at === null || Date.parse(a.released_at) > a0),
    )
    .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at) || a.vehicle_id.localeCompare(b.vehicle_id));
}

/**
 * Окно моментов отрезка держания, обрезанное периодом (если он задан). Даты локальные, в
 * поясе организации: полночь по Берлину — не полночь UTC, и закрепление, снятое в 23:30,
 * иначе попало бы в следующий день.
 */
export function segmentWindow(
  seg: Pick<HoldingSegment, "from" | "until">,
  tz: string,
  period: { from: string; to: string } | null = null,
): { fromAt: string; toAt: string } {
  let from = seg.from;
  let until = seg.until;
  if (period) {
    const end = addDays(period.to, 1);
    if (from === null || from < period.from) from = period.from;
    if (until === null || until > end) until = end;
  }
  return {
    // «С начала журнала» — любое закрепление до первой записи тоже его.
    fromAt: from ? localToUtcIso(`${from}T00:00`, tz) : "1970-01-01T00:00:00.000Z",
    toAt: until ? localToUtcIso(`${until}T00:00`, tz) : "9999-12-31T00:00:00.000Z",
  };
}

// ── Пачки «Указать машину» ───────────────────────────────────────────────────

export type OverrideRow = DetailTxRow & {
  vehicle_override_id: string | null;
  override_by: string | null;
  override_at: string | null;
  override_note: string;
};

/**
 * Пачка ручной привязки: строки, привязанные ОДНИМ нажатием — один автор, один момент
 * (`override_at` общий на пачку), одна заметка, одна машина. По этим четырём признакам
 * «Отменить» снимает ровно её и не трогает привязку, сделанную до или после.
 */
export type OverrideBatch = { by: string; at: string; note: string; vehicleId: string; txIds: string[] };

/** Строка — из этой пачки? Момент сравниваем как момент: база отдаёт «+00:00», JS пишет «Z». */
export function inBatch(
  row: Pick<OverrideRow, "vehicle_override_id" | "override_by" | "override_at" | "override_note">,
  batch: Pick<OverrideBatch, "by" | "at" | "note" | "vehicleId">,
): boolean {
  return (
    row.vehicle_override_id === batch.vehicleId &&
    row.override_by === batch.by &&
    row.override_note === batch.note &&
    row.override_at !== null &&
    Date.parse(row.override_at) === Date.parse(batch.at)
  );
}

/**
 * Пачки ручной привязки среди строк находки, свежие сверху. Привязка, сделанная на карточке
 * заправки, — тоже пачка (из одной строки): отменить её из аудита так же законно, как снять там.
 */
export function overrideBatches(rows: readonly OverrideRow[]): OverrideBatch[] {
  const map = new Map<string, OverrideBatch>();
  for (const r of rows) {
    if (!r.vehicle_override_id || !r.override_by || !r.override_at) continue;
    const key = `${r.override_by}|${Date.parse(r.override_at)}|${r.override_note}|${r.vehicle_override_id}`;
    const batch = map.get(key) ?? {
      by: r.override_by,
      at: r.override_at,
      note: r.override_note,
      vehicleId: r.vehicle_override_id,
      txIds: [],
    };
    // Одна заправка — один раз, даже если строку подали дважды (две выборки одной страницы).
    if (!batch.txIds.includes(r.id)) batch.txIds.push(r.id);
    map.set(key, batch);
  }
  return [...map.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.vehicleId.localeCompare(b.vehicleId));
}

/** Строки находки без машины — их и предлагает «Указать машину». */
export function assignableIds(rows: readonly Pick<DetailTxRow, "id" | "vehicle_id">[]): string[] {
  return rows.filter((r) => r.vehicle_id === null).map((r) => r.id);
}
