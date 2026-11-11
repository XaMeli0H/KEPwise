// src/lib/fuel-audit/month-summary-screen.ts — модель блока «Итог месяца» на экране: снимок из
// журнала плюс то, что читается СЕЙЧАС (имена, номера, комментарии аудитора, решения).
// Чистая логика, без Supabase и Date.now(): модель одна на экран, письмо и PDF.
//
// Имена в снимок не пишутся — их ищут по id при показе: стёртый по ст. 17 DSGVO человек не
// должен жить в замороженном журнале. Сотрудник, которого нет в справочнике, считается стёртым.
import { ERASED_EMPLOYEE_NAME } from "@/lib/personnel/erasure";
import { normalizeStatus, type MonthKey, type MonthStatusKind } from "./month";
import {
  decisionsChanged, monthColumn, type MonthColumn, type MonthSummarySnapshot, type SnapshotState, type SummaryPerson,
} from "./month-summary";
import type { FuelAuditFindingStatus } from "@/types/database";
import { t, type Locale } from "@/lib/i18n/messages";

export { ERASED_EMPLOYEE_NAME };

/** Сколько блоков людей видно сразу; остальные — под «Ещё N». */
export const PEOPLE_SHOWN = 5;

export type PeopleDirectory = {
  /** id сотрудника → имя и «уже не работает». Нет в карте — человек стёрт или удалён. */
  employees: ReadonlyMap<string, { name: string; archived: boolean }>;
  /** id машины → госномер. Нет в карте — машину удалили. */
  plates: ReadonlyMap<string, string>;
  /** id карты → номер. */
  cards: ReadonlyMap<string, string>;
};

export type PersonLine = {
  key: string;
  kind: SummaryPerson["kind"];
  /** Имя человека; null — имени нет (стёрто или удалено) либо это блок карты, машины или «прочее». */
  title: string | null;
  /** «Уже не работает» (в архиве). */
  former: boolean;
  /** Имя стёрто: вместо него показываем карты и госномера. */
  erased: boolean;
  cards: string[];
  plates: string[];
  /** Хотя бы одной машины блока в справочнике уже нет. */
  vehicleGone: boolean;
  violations: number;
  liters: number;
  netEur: number;
  streak: number;
  findingIds: string[];
  /** Непустые комментарии аудитора к нарушениям блока — по решениям на сейчас, в порядке `findingIds`. */
  comments: string[];
  /**
   * Куда ведёт «Открыть замечания»: `binding` — все находки блока на сейчас «без привязки» (A9),
   * а их шаг «Привязка» показывает списком, без блоков; `step` — блок «прочее», своего адреса у
   * него нет (весь шаг «Находки»); `block` — блок человека в шаге «Находки».
   */
  link: "binding" | "step" | "block";
};

export type SummaryStamp = { note: string; signedBy: string | null; signedAt: string; collected: boolean };

export type SummaryScreenModel = {
  summary: MonthSummarySnapshot;
  note: string;
  signedBy: string | null;
  signedAt: string;
  collected: boolean;
  /** Сколько решений по замечаниям изменилось после закрытия. */
  changedDecisions: number;
  people: { shown: PersonLine[]; hidden: PersonLine[] };
  /** У прошлого месяца нет снимка: повторы не определить. */
  prevMissingNote: boolean;
  /** Этот месяц, затем два предыдущих (ближний первым). */
  columns: { month: MonthKey; column: MonthColumn }[];
  /** Медиана групп парка в снимке прошлого месяца по ключу группы; нет снимка — карта пуста. */
  fleetPrev: ReadonlyMap<string, number | null>;
  /** В компании больше одной локации: итог по всей компании. */
  companyWide: boolean;
};

type CurrentFinding = { id: string; rule: string; status: FuelAuditFindingStatus; resolved_gone: boolean; comment: string | null };

/** Правило «заправка без привязки»: такие решения шаг «Привязка» держит у себя (`splitForMonth`). */
const BINDING_RULE = "A9";

function linkOf(person: SummaryPerson, ruleOf: ReadonlyMap<string, string>): PersonLine["link"] {
  const rules = person.findingIds.map((id) => ruleOf.get(id)).filter((r): r is string => r !== undefined);
  if (rules.length > 0 && rules.every((r) => r === BINDING_RULE)) return "binding";
  return person.kind === "other" ? "step" : "block";
}

function personLine(
  person: SummaryPerson,
  directory: PeopleDirectory,
  commentsOf: ReadonlyMap<string, string>,
  ruleOf: ReadonlyMap<string, string>,
): PersonLine {
  const entry = person.kind === "person" && person.refId ? directory.employees.get(person.refId) : undefined;
  const erased = person.kind === "person" && (!entry || entry.name === ERASED_EMPLOYEE_NAME);
  const cards = person.cardIds.map((id) => directory.cards.get(id)).filter((x): x is string => Boolean(x));
  if (person.cardNumber) cards.push(person.cardNumber);
  const plates = person.vehicleIds.map((id) => directory.plates.get(id)).filter((x): x is string => Boolean(x));
  return {
    key: person.key,
    kind: person.kind,
    title: person.kind === "person" && !erased ? (entry?.name.trim() || null) : null,
    former: person.kind === "person" && !erased && Boolean(entry?.archived),
    erased,
    cards,
    plates,
    vehicleGone: person.vehicleIds.some((id) => !directory.plates.has(id)),
    violations: person.violations,
    liters: person.liters,
    netEur: person.netEur,
    streak: person.streak,
    findingIds: person.findingIds,
    comments: person.findingIds.map((id) => commentsOf.get(id)).filter((c): c is string => Boolean(c)),
    link: linkOf(person, ruleOf),
  };
}

/**
 * Подпись вида замечаний в «Чем кончился аудит». Ключ — из снимка; словарь его не знает (вид
 * переименовали или снимок чужой) — общая подпись «Остальные», а не сырой ключ на экране.
 */
export function byRuleLabel(locale: Locale, key: string): string {
  if (key === "other") return t(locale, "fuelSumRuleOther");
  const text = t(locale, key);
  return text === key ? t(locale, "fuelSumRuleOther") : text;
}

export function buildSummaryScreen(p: {
  month: MonthKey;
  summary: MonthSummarySnapshot;
  stamp: SummaryStamp;
  directory: PeopleDirectory;
  currentFindings: readonly CurrentFinding[];
  neighbours: readonly { month: MonthKey; status: MonthStatusKind; state: SnapshotState }[];
  companyWide: boolean;
}): SummaryScreenModel {
  // Комментарий читается у нарушений на сейчас: решение сменили — старый текст к нему не относится.
  const commentsOf = new Map<string, string>();
  for (const f of p.currentFindings) {
    const text = (f.comment ?? "").trim();
    if (text && !f.resolved_gone && normalizeStatus(f.status) === "violation") commentsOf.set(f.id, text);
  }
  // Ушедшие находки шаг «Привязка» не показывает: по ним ссылку не выбираем.
  const ruleOf = new Map(p.currentFindings.filter((f) => !f.resolved_gone).map((f) => [f.id, f.rule]));
  const lines = p.summary.people.map((x) => personLine(x, p.directory, commentsOf, ruleOf));

  const columns: SummaryScreenModel["columns"] = [
    { month: p.month, column: { kind: "snapshot", summary: p.summary } },
    ...p.neighbours.map((n) => ({ month: n.month, column: monthColumn(n.status, n.state) })),
  ];
  const prev = columns[1]?.column;
  const fleetPrev = new Map<string, number | null>();
  if (prev?.kind === "snapshot") for (const g of prev.summary.fleet.groups) fleetPrev.set(g.key, g.median);

  return {
    summary: p.summary,
    note: p.stamp.note.trim(),
    signedBy: p.stamp.signedBy,
    signedAt: p.stamp.signedAt,
    collected: p.stamp.collected,
    changedDecisions: decisionsChanged(p.summary, p.currentFindings),
    people: { shown: lines.slice(0, PEOPLE_SHOWN), hidden: lines.slice(PEOPLE_SHOWN) },
    prevMissingNote: !p.summary.prevMonthHadSnapshot,
    columns,
    fleetPrev,
    companyWide: p.companyWide,
  };
}

export type SummarySectionKind = "block" | "missing" | "reopened" | "none";

/**
 * Что показать на месте итога: решает СТАТУС месяца, журнал лишь отдаёт снимок закрытому.
 * Открытый снова (был закрыт) — «итог появится», даже если последнее закрытие в журнале несёт
 * снимок; закрытый с битым или отсутствующим снимком — «не собрался»; остальные статусы — ничего.
 */
export function summarySectionKind(status: MonthStatusKind, state: SnapshotState): SummarySectionKind {
  if (status === "reopened") return state.state === "never_closed" ? "none" : "reopened";
  if (status !== "closed") return "none";
  return state.state === "snapshot" ? "block" : "missing";
}
