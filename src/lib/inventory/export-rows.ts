// Выгрузка реестра для Steuerberater (спек 9, п. 2): чистая сборка разделов.
// Без I/O и без текстов — подписи и вёрстку строит export-rows-document.ts, чтение
// из базы — export-rows-server.ts.
//
// Три раздела, вещь — ровно в одном:
//   active   — действующие;
//   missing  — пропавшие;
//   disposed — списанные (Ausmusterung) ВНУТРИ Geschäftsjahr.
// Вещь, списанная в другом году, не попадает никуда: Verzeichnis показывает
// состояние на дату выгрузки (до этапа 2), а не на конец года.
//
// Инвентарь общий на фирму (240): в файл идут вещи видимых человеку мест (RLS), место —
// полной подписью («Potsdam · Склад»). Шапка не даёт файлу молча оказаться неполным:
// она перечисляет места-локации фирмы — вошедшие и те, к которым доступа нет
// («ohne Zugriff»), — и общие места, со статусом пересчёта у каждой группы.
import type { DisposalReason, ItemCategory, ItemKind, ItemStatus, ItemUnit } from "@/types/inventory";
import { valueClassHint } from "./logic";
import type { LocationInfo, PlaceRow } from "./place-tree";
import { quantityHiddenFor } from "./register";

/** Вещь для выгрузки: поля строки реестра плюс подпись места. */
export interface ExportItem {
  id: string;
  inventory_number: string;
  name: string;
  kind: ItemKind;
  category: ItemCategory;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  place_id: string;
  /** Полная подпись места («Potsdam · Склад»; у одной локации — «Склад»). */
  place_label: string;
  /** Дата отчёта последнего закрытого пересчёта, где есть строка вещи (`lastCountByItem`). */
  last_counted_on: string | null;
  purchased_on: string | null;
  /** Нетто за ЕДИНИЦУ. */
  unit_cost_net: number | null;
  supplier: string | null;
  invoice_number: string | null;
  quantity: number;
  /**
   * Слепой счёт (спек 6.3, п. 2): остаток вещи по количеству держит открытый
   * пересчёт с `blind_stock` — реестр его скрывает, и выгрузка не вправе выдать
   * то, что экран прячет. Решает загрузчик по правилу `quantityHiddenFor`.
   */
  quantityHidden?: boolean;
  unit: ItemUnit;
  status: ItemStatus;
  disposed_on: string | null;
  disposal_reason: DisposalReason | null;
  disposal_proceeds_net: number | null;
}

/**
 * Группа мест в шапке выгрузки: место-локация (с комнатами) или общие места фирмы.
 * `id` — локация (организация) или `"shared"`.
 */
export interface ExportLocation {
  id: string;
  kind: "location" | "shared";
  /** Подпись локации; у общих мест — пусто (подпись ставит документ). */
  label: string;
  /** false — место-локация человеку не видно: в файле её вещей нет («ohne Zugriff»). */
  included: boolean;
  /** Состояние пересчёта: counting | review | closed | null (пересчётов не было). */
  countStatus: string | null;
  /** Дата отчёта последнего закрытого пересчёта. */
  countedOn?: string | null;
}

export type GwgHint = "le250" | "gwg" | "over800" | null;

export interface ExportRow {
  id: string;
  inventory_number: string;
  name: string;
  kind: ItemKind;
  category: ItemCategory;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  /** Полная подпись места — колонка «Ort». */
  placeLabel: string;
  /** Дата отчёта последнего пересчёта, где вещь была в списке; null — ни разу. */
  lastCountedOn: string | null;
  purchased_on: string | null;
  unit_cost_net: number | null;
  supplier: string | null;
  invoice_number: string | null;
  /** null — остаток скрыт слепым счётом. */
  quantity: number | null;
  unit: ItemUnit;
  /** Цена × количество; null — цены нет или остаток скрыт. */
  valueNet: number | null;
  /** Остаток скрыт слепым счётом (вещь по количеству). */
  quantityHidden: boolean;
  /** Подсказка GWG — только у штучных и только подсказка. */
  gwg: GwgHint;
  disposed_on: string | null;
  disposal_reason: DisposalReason | null;
  disposal_proceeds_net: number | null;
}

export interface SectionTotals {
  rows: number;
  /** Сумма «цена × количество» по строкам с ценой. */
  valueNet: number;
  /** Строк без цены: в сумму они не вошли. */
  withoutPrice: number;
}

export interface DisposedTotals extends SectionTotals {
  /** Выручка нетто; у строк без выручки — ничего. */
  proceedsNet: number;
}

export interface ExportHeader {
  fiscalYear: number;
  /** Группы шапки: места-локации фирмы, затем общие места. */
  locations: ExportLocation[];
  included: ExportLocation[];
  excluded: ExportLocation[];
  /** Все места-локации вошли. */
  complete: boolean;
  /** Остатки части вещей скрыты слепым счётом: суммы по ним неполны. */
  quantityHidden: boolean;
}

export interface ExportSections {
  header: ExportHeader;
  active: ExportRow[];
  missing: ExportRow[];
  disposed: ExportRow[];
  totals: { active: SectionTotals; missing: SectionTotals; disposed: DisposedTotals };
}

/**
 * Geschäftsjahr по умолчанию: до 31.03 включительно — прошедший календарный год
 * (закрывают его баланс), потом — текущий. `today` — ISO-день в поясе компании.
 */
export function defaultFiscalYear(today: string): number {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month <= 3 ? year - 1 : year;
}

const cents = (n: number): number => Math.round(n * 100);

function toRow(i: ExportItem): ExportRow {
  const hidden = quantityHiddenFor(i, Boolean(i.quantityHidden), true);
  const value = hidden || i.unit_cost_net == null ? null : cents(i.unit_cost_net) * i.quantity;
  return {
    id: i.id,
    inventory_number: i.inventory_number,
    name: i.name,
    kind: i.kind,
    category: i.category,
    manufacturer: i.manufacturer,
    model: i.model,
    serial_number: i.serial_number,
    placeLabel: i.place_label,
    lastCountedOn: i.last_counted_on,
    purchased_on: i.purchased_on,
    unit_cost_net: i.unit_cost_net,
    supplier: i.supplier,
    invoice_number: i.invoice_number,
    quantity: hidden ? null : i.quantity,
    quantityHidden: hidden,
    unit: i.unit,
    valueNet: value == null ? null : Math.round(value) / 100,
    gwg: valueClassHint({ kind: i.kind, unit_cost_net: i.unit_cost_net }),
    disposed_on: i.disposed_on,
    disposal_reason: i.disposal_reason,
    disposal_proceeds_net: i.disposal_proceeds_net,
  };
}

function totalsOf(rows: ExportRow[]): SectionTotals {
  let value = 0;
  let without = 0;
  for (const r of rows) {
    // Скрытый остаток — не «нет цены»: цена есть, нет количества (отдельная пометка в шапке).
    if (r.quantityHidden) continue;
    if (r.valueNet == null) without++;
    else value += cents(r.valueNet);
  }
  return { rows: rows.length, valueNet: value / 100, withoutPrice: without };
}

const byNumber = (a: ExportRow, b: ExportRow): number =>
  a.inventory_number.localeCompare(b.inventory_number, "de", { numeric: true, sensitivity: "base" }) ||
  a.id.localeCompare(b.id);

/**
 * Разделы выгрузки. Вещи приходят уже отобранные RLS (только видимые места), поэтому
 * здесь их не фильтруют по группам: группа без доступа просто не даёт строк.
 */
export function exportSections(
  items: ExportItem[],
  disposals: ExportItem[],
  fiscalYear: number,
  locations: ExportLocation[],
): ExportSections {
  const from = `${fiscalYear}-01-01`;
  const to = `${fiscalYear}-12-31`;

  // Одна вещь — одна строка, даже если пришла из обоих списков.
  const seen = new Set<string>();
  const active: ExportRow[] = [];
  const missing: ExportRow[] = [];
  const disposed: ExportRow[] = [];
  for (const i of [...items, ...disposals]) {
    if (seen.has(i.id)) continue;
    seen.add(i.id);
    const row = toRow(i);
    if (i.status === "active") active.push(row);
    else if (i.status === "missing") missing.push(row);
    else if (i.status === "disposed" && i.disposed_on && i.disposed_on >= from && i.disposed_on <= to) {
      disposed.push(row);
    }
  }
  active.sort(byNumber);
  missing.sort(byNumber);
  disposed.sort(byNumber);

  const proceeds = disposed.reduce((n, r) => n + (r.disposal_proceeds_net == null ? 0 : cents(r.disposal_proceeds_net)), 0);
  return {
    header: {
      fiscalYear,
      locations,
      included: locations.filter((l) => l.included),
      excluded: locations.filter((l) => !l.included),
      complete: locations.every((l) => l.included),
      quantityHidden: [...active, ...missing, ...disposed].some((r) => r.quantityHidden),
    },
    active,
    missing,
    disposed,
    totals: {
      active: totalsOf(active),
      missing: totalsOf(missing),
      disposed: { ...totalsOf(disposed), proceedsNet: proceeds / 100 },
    },
  };
}

/**
 * Состояние пересчёта локации по её пересчётам: открытый (counting/review) важнее
 * закрытого; из закрытых — с самой поздней датой отчёта; аннулированные не считаются.
 */
export function latestCountState(
  counts: { status: string; reference_date: string | null; closed_at?: string | null }[],
): { status: string | null; countedOn: string | null } {
  const open = counts.find((c) => c.status === "counting" || c.status === "review");
  if (open) return { status: open.status, countedOn: null };
  const closed = counts
    .filter((c) => c.status === "closed")
    .sort(
      (a, b) =>
        (b.reference_date ?? "").localeCompare(a.reference_date ?? "") ||
        (b.closed_at ?? "").localeCompare(a.closed_at ?? ""),
    );
  return closed.length ? { status: "closed", countedOn: closed[0].reference_date } : { status: null, countedOn: null };
}

/** Пересчёт для выгрузки — старый (на депо, до 240) или новый (фирмы, на голове). */
export interface ExportCount {
  id: string;
  organization_id: string;
  status: string;
  reference_date: string | null;
  closed_at: string | null;
  /** Рамка пересчёта фирмы; null — старый пересчёт всей локации. */
  place_ids: string[] | null;
}

/** Живая строка пересчёта: какая вещь и в каком месте (снимок) была в списке. */
export interface ExportCountLine {
  count_id: string;
  item_id: string | null;
  place_id: string | null;
}

/**
 * Последний пересчёт каждой вещи (спек 08.10, § 7): дата отчёта последнего ЗАКРЫТОГО
 * пересчёта, в котором у вещи есть строка, — старого или нового, всё равно. Не по
 * месту и не по локации: вещь могла переехать, а пересчёт фирмы покрывает несколько
 * локаций сразу.
 */
export function lastCountByItem(counts: ExportCount[], lines: ExportCountLine[]): Map<string, string> {
  const closedOn = new Map<string, string>();
  for (const c of counts) if (c.status === "closed" && c.reference_date) closedOn.set(c.id, c.reference_date);
  const out = new Map<string, string>();
  for (const l of lines) {
    const day = closedOn.get(l.count_id);
    if (!l.item_id || !day) continue;
    const prev = out.get(l.item_id);
    if (!prev || day > prev) out.set(l.item_id, day);
  }
  return out;
}

/**
 * Группы шапки: каждая локация фирмы (головная первой — порядок `locations`) и, если
 * человек видит общие места, они отдельной строкой. Место-локация не видна — группа
 * «ohne Zugriff». Статус пересчёта группы: открытый пересчёт, чья рамка задевает её
 * места, важнее закрытого; закрытый — последний, где есть строка в её месте.
 * `places` — видимые места (RLS), и архивные.
 */
export function exportGroups(
  places: PlaceRow[],
  locations: LocationInfo[],
  counts: ExportCount[],
  lines: ExportCountLine[],
): ExportLocation[] {
  const stateOf = (placeIds: Set<string>, locationOrgId: string | null) => {
    const touched = new Set(lines.filter((l) => l.place_id && placeIds.has(l.place_id)).map((l) => l.count_id));
    const relevant = counts.filter((c) =>
      c.place_ids
        ? c.place_ids.some((id) => placeIds.has(id)) || touched.has(c.id)
        : touched.has(c.id) || (locationOrgId !== null && c.organization_id === locationOrgId),
    );
    return latestCountState(relevant);
  };

  const out: ExportLocation[] = locations.map((loc) => {
    const own = places.find((p) => p.kind === "location" && p.location_org_id === loc.orgId);
    if (!own) {
      return { id: loc.orgId, kind: "location", label: loc.label, included: false, countStatus: null, countedOn: null };
    }
    const ids = new Set(
      places.filter((p) => p.id === own.id || (p.kind === "room" && p.parent_place_id === own.id)).map((p) => p.id),
    );
    const state = stateOf(ids, loc.orgId);
    return { id: loc.orgId, kind: "location", label: loc.label, included: true, countStatus: state.status, countedOn: state.countedOn };
  });
  const shared = places.filter((p) => p.kind === "shared");
  if (shared.length) {
    const state = stateOf(new Set(shared.map((p) => p.id)), null);
    out.push({ id: "shared", kind: "shared", label: "", included: true, countStatus: state.status, countedOn: state.countedOn });
  }
  return out;
}

/**
 * Локации компании из ответа `company_org_ids` (выгрузка, подписи мест — locations-server).
 * Сбой или пустой ответ — исключение, текст без «export»: зовут не только из выгрузки.
 * Выгрузка, молча сузившаяся до одной локации, при шапке «Alle Standorte der Firma
 * sind enthalten» — ровно та неполнота, которую спек запрещает. (`companyOrgIdsOf`
 * для файлов глотает ошибку и отдаёт только свою организацию — здесь так нельзя.)
 */
export function companyLocationIds(
  data: unknown,
  error: { message: string } | null,
  ownOrgId: string,
): string[] {
  if (error) throw new Error(`inventory company_org_ids: ${error.message}`);
  const ids = Array.isArray(data) ? data.filter((x): x is string => typeof x === "string") : [];
  if (!ids.length || !ids.includes(ownOrgId)) throw new Error("inventory company_org_ids: empty result");
  return [...new Set(ids)];
}
