// src/lib/marktzugang/export-model.ts — чистая модель выгрузок Marktzugang
// (этап 5, спек § 12 и решения § 12.6): цифры Eigenerklärung PQ-KEP по
// категориям формы v15.2, состав пакета по строкам трекера, строки
// чек-листа BNetzA. Без I/O: сервер собирает PDF, экран показывает
// предпросмотр тем же построителем.
import type { HeadcountRow } from "./facts";
import type { Tracker, TrackerRow } from "./trackers";

// ── Eigenerklärung: категории ────────────────────────────────────────────────

export const EK_CATEGORIES = [
  "vollzeit",
  "teilzeit",
  "voruebergehend",
  "verliehen",
  "minijob",
  "andere",
  "ueberlassen",
  "gf",
] as const;
export type EkCategory = (typeof EK_CATEGORIES)[number];

/** Подписи категорий — по-немецки, как в форме PQ-KEP v15.2. */
export const EK_LABEL_DE: Record<EkCategory, string> = {
  vollzeit: "Vollzeitbeschäftigte",
  teilzeit: "Teilzeitbeschäftigte",
  voruebergehend: "vorübergehend Beschäftigte",
  verliehen: "verliehene Beschäftigte",
  minijob: "Minijobber (geringfügig Beschäftigte)",
  andere: "andere (Auszubildende, Praktikanten, Werkstudenten)",
  ueberlassen: "überlassene Beschäftigte (Leiharbeit)",
  gf: "Geschäftsführer, ausführend tätig",
};

const BY_TYPE: Record<string, EkCategory> = {
  full_time: "vollzeit",
  part_time: "teilzeit",
  temporary: "voruebergehend",
  lent_out: "verliehen",
  mini_job: "minijob",
  borrowed: "ueberlassen",
  managing_director: "gf",
};

/**
 * Категория формы (спек § 12.6 п. 5): PGR важнее типа занятости — 109
 * Minijob, 110 kurzfristig (vorübergehend), 102/105/106 (Azubi, Praktikant,
 * Werkstudent) → andere. Тип `unknown` без PGR — null: пробел данных, в
 * «andere» не прячем.
 */
export function ekCategory(row: Pick<HeadcountRow, "category" | "personengruppe">): EkCategory | null {
  const pgr = row.personengruppe ?? null;
  if (pgr === "109") return "minijob";
  if (pgr === "110") return "voruebergehend";
  if (pgr === "102" || pgr === "105" || pgr === "106") return "andere";
  return BY_TYPE[row.category] ?? null;
}

/** kep = null — «в KEP» не внесено (ручные цифры): печатается как «k. A.», не нулём. */
export type EkCell = { total: number; kep: number | null };

export type EkColumn = {
  /** Год (прошлые — среднегодовые) или null — «aktuell» на сегодня. */
  year: number | null;
  source: "average" | "today" | "manual";
  cells: Record<EkCategory, EkCell>;
  sum: EkCell;
  /** Людей, которых нельзя отнести к категории (тип не указан). */
  unclassified: number;
};

type NumRow = Pick<HeadcountRow, "category" | "personengruppe" | "kep"> & { headcount: number };

export type ManualRow = { year: number; category: EkCategory; total: number; kep: number | null };

const round1 = (n: number) => Math.round(n * 10) / 10;

function emptyCells(): Record<EkCategory, EkCell> {
  return Object.fromEntries(EK_CATEGORIES.map((c) => [c, { total: 0, kep: 0 }])) as Record<EkCategory, EkCell>;
}

/**
 * Колонка формы. Ручные цифры года (владелец 29.09) целиком заменяют
 * посчитанные: смешивать «из карточек» и «вручную» в одной колонке нельзя —
 * человек вводил их как полную картину года.
 */
export function ekColumn(year: number | null, rows: readonly NumRow[], manual: readonly ManualRow[] = []): EkColumn {
  const cells = emptyCells();
  let unclassified = 0;
  const own = year !== null ? manual.filter((m) => m.year === year) : [];
  // Сумма — из точных долей, потом округление: иначе Σ расходится с суммой
  // строк на 0,1–0,5 (QA этапа 5).
  let sumTotal = 0;
  let sumKep: number | null = 0;
  if (own.length > 0) {
    for (const m of own) {
      cells[m.category] = { total: round1(m.total), kep: m.kep === null ? null : round1(m.kep) };
      sumTotal += m.total;
      sumKep = sumKep === null || m.kep === null ? null : sumKep + m.kep;
    }
  } else {
    const raw = Object.fromEntries(EK_CATEGORIES.map((c) => [c, { total: 0, kep: 0 }])) as Record<EkCategory, { total: number; kep: number }>;
    for (const r of rows) {
      const cat = ekCategory(r);
      if (!cat) {
        unclassified += r.headcount;
        continue;
      }
      raw[cat].total += r.headcount;
      if (r.kep) raw[cat].kep += r.headcount;
      sumTotal += r.headcount;
      if (r.kep) sumKep = (sumKep ?? 0) + r.headcount;
    }
    for (const c of EK_CATEGORIES) cells[c] = { total: round1(raw[c].total), kep: round1(raw[c].kep) };
  }
  return {
    year,
    source: own.length > 0 ? "manual" : year === null ? "today" : "average",
    cells,
    sum: { total: round1(sumTotal), kep: sumKep === null ? null : round1(sumKep) },
    unclassified: round1(unclassified),
  };
}

/** Годы формы: два прошлых и текущий (aktuell). */
export function ekYears(today: string): [number, number, number] {
  const y = Number(today.slice(0, 4));
  return [y - 2, y - 1, y];
}

export type FleetCount = { light: number; heavy: number; unknown: number };

export function fleetCount(rows: readonly { weight_class: string; used_for_kep: boolean; vehicles: number }[]): FleetCount {
  const out: FleetCount = { light: 0, heavy: 0, unknown: 0 };
  for (const r of rows) {
    if (!r.used_for_kep) continue;
    if (r.weight_class === "heavy") out.heavy += r.vehicles;
    else if (r.weight_class === "light") out.light += r.vehicles;
    else out.unknown += r.vehicles;
  }
  return out;
}

/** В KEPwise нет ни одной машины — «0 / 0» не факт, а пробел данных (QA 29.09, E2). */
export function fleetEmpty(rows: readonly { vehicles: number }[]): boolean {
  return rows.reduce((n, r) => n + r.vehicles, 0) === 0;
}

/**
 * Сотрудники для анкеты BNetzA — одно правило для экрана и листа: без
 * Leiharbeit (überlassene) и GF. Раньше лист брал сумму всех категорий
 * Eigenerklärung, и числа на экране и в PDF расходились (QA 29.09, E1).
 */
export function bnetzaStaff(rows: readonly { category: string; kep: boolean; headcount: number }[]): { total: number; kep: number } {
  const staff = rows.filter((r) => r.category !== "borrowed" && r.category !== "managing_director");
  return {
    total: staff.reduce((n, r) => n + r.headcount, 0),
    kep: staff.filter((r) => r.kep).reduce((n, r) => n + r.headcount, 0),
  };
}

export type TurnoverRow = {
  year: number;
  subcontractor_id: string | null;
  total_eur: number | null;
  kep_eur: number | null;
  through_date: string | null;
};

// ── Пакет: состав по строкам трекера ─────────────────────────────────────────

export type PackageStatus =
  /** Подтверждённый текущий документ — в пакет. */
  | "included"
  /** Просрочен — в пакет с пометкой «abgelaufen am …» (решение владельца 29.09). */
  | "expired"
  /** Нет документа (или не хватает данных, чтобы понять, нужен ли). */
  | "missing"
  /** Документ есть, но не подтверждён — не кладём. */
  | "unconfirmed"
  /** Закрытый документ, выгружающему недоступен — «wird gesondert nachgereicht». */
  | "later"
  /** Фирма отметила «не относится». */
  | "not_applicable";

export type PackageEntry = {
  /** Порядковый номер пункта списка (1…). */
  position: number;
  docTypes: string[];
  instanceKey: string | null;
  status: PackageStatus;
  docId: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  mandatory: boolean;
  /** PQ-KEP: к проверке старше «N месяцев» — обновить перед отправкой. */
  refreshForCheck: boolean;
  /**
   * Строка трекера красная «проблема» (долги по налогам, записи в реестре —
   * R-D1/R-D7): файл в пакет идёт (находки на чужие документы не пишем, § 12.6
   * п. 8), но пакет не «полный» (QA 29.09, J1).
   */
  blocked: boolean;
};

export type PackageDoc = { id: string; status: string; restricted: boolean; hiddenRestricted?: boolean };

function entryStatus(row: TrackerRow, doc: PackageDoc | null, canSeeRestricted: boolean): PackageStatus {
  switch (row.state) {
    case "marked":
      return "not_applicable";
    case "unconfirmed":
      return "unconfirmed";
    case "missing":
    case "undetermined":
      return "missing";
    default:
      break;
  }
  if (!doc) return "missing";
  if (doc.restricted && (!canSeeRestricted || doc.hiddenRestricted)) return "later";
  if (doc.status !== "ok") return "unconfirmed";
  return row.state === "expired" ? "expired" : "included";
}

/**
 * Пункты пакета в порядке списка. «В истории» (касса без людей, бывший GF) —
 * не пункт пакета: продлевать и подавать нечего.
 */
export function packageEntries(
  tracker: Tracker,
  docs: readonly PackageDoc[],
  opts: { canSeeRestricted: boolean },
): PackageEntry[] {
  const out: PackageEntry[] = [];
  let position = 0;
  for (const item of tracker.items) {
    position++;
    for (const row of item.rows) {
      if (row.state === "historic") continue;
      const doc = row.doc ? (docs.find((d) => d.id === row.doc!.id) ?? null) : null;
      out.push({
        position,
        docTypes: item.docTypes,
        instanceKey: row.instanceKey,
        status: entryStatus(row, doc, opts.canSeeRestricted),
        docId: doc && !doc.hiddenRestricted ? doc.id : null,
        issuedOn: row.doc?.issued_on ?? null,
        expiresOn: row.expiresOn,
        mandatory: item.mandatory,
        refreshForCheck: row.refreshForCheck,
        blocked: row.state === "problem",
      });
    }
  }
  return out;
}

/**
 * Номера пунктов для обложки: пункт с несколькими строками (справки касс,
 * документы GF) — «13.1», «13.2», иначе «13» (прогон BRO: десять «13» подряд).
 */
export function entryNumbers(entries: readonly Pick<PackageEntry, "position">[]): string[] {
  const total = new Map<number, number>();
  for (const e of entries) total.set(e.position, (total.get(e.position) ?? 0) + 1);
  const seen = new Map<number, number>();
  return entries.map((e) => {
    if ((total.get(e.position) ?? 0) < 2) return String(e.position);
    const n = (seen.get(e.position) ?? 0) + 1;
    seen.set(e.position, n);
    return `${e.position}.${n}`;
  });
}

/**
 * Полный пакет (спек § 12.6 п. 8): все обязательные пункты в пакете и
 * действуют, ничего не «к проверке обновить». Закрытое, которое приложит админ,
 * полноты не отнимает — оно есть.
 */
export function packageComplete(entries: readonly PackageEntry[]): boolean {
  return entries
    .filter((e) => e.mandatory)
    .every((e) => (e.status === "included" || e.status === "later" || e.status === "not_applicable") && !e.refreshForCheck && !e.blocked);
}

/** Что попадёт в файл (просроченные — тоже, с пометкой). */
export function packageFiles(entries: readonly PackageEntry[]): PackageEntry[] {
  return entries.filter((e) => (e.status === "included" || e.status === "expired") && e.docId);
}

/** Строка обложки для пункта — по-немецки, без находок и цветов (§ 12.6 п. 8–9). */
export function coverStatusDe(e: PackageEntry, formatDate: (iso: string) => string): string {
  switch (e.status) {
    case "included":
      return e.issuedOn ? `liegt bei (ausgestellt ${formatDate(e.issuedOn)})` : "liegt bei";
    case "expired":
      return e.expiresOn ? `liegt bei — abgelaufen am ${formatDate(e.expiresOn)}, wird aktualisiert` : "liegt bei — abgelaufen";
    case "later":
      return "wird gesondert nachgereicht";
    case "unconfirmed":
    case "missing":
      return "fehlt — wird nachgereicht";
    case "not_applicable":
      return "entfällt";
  }
}

// ── Имена файлов ─────────────────────────────────────────────────────────────

/** Кусок имени файла: латиница, цифры, дефис — без умлаутов и пробелов. */
export function fileSlug(s: string): string {
  return s
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/Ä/g, "Ae")
    .replace(/Ö/g, "Oe")
    .replace(/Ü/g, "Ue")
    .replace(/ß/g, "ss")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
