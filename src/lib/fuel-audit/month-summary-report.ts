// src/lib/fuel-audit/month-summary-report.ts — полный отчёт к итогу месяца (спек 2026-11-12):
// модель блоков 8 «Замечания и решения» и 9 «Журнал месяца» PDF. Чистая логика: находки,
// владельцы блоков, справочник и журнал приходят параметрами, без Supabase и Date.now().
//
// Что печатается в блоке 8: все замечания месяца, которые считает «Чем кончился аудит» (решённые
// и ещё актуальные, в том числе заправки без привязки), плюс замечания без решения. «Больше не
// актуально» (`resolved_gone`) не печатается — только их число.
// Группы — по людям, как шаг «Находки»: сначала люди с нарушениями в порядке блока «С кем
// говорить» (их подпись — та же строка `PersonLine`), затем остальные блоки — люди, карты, машины,
// «без привязки» — по названию. Внутри блока: «Нарушение» → «Без решения» → «Не та машина» →
// «В порядке», затем по дате.
// Журнал — по времени, старые сверху, повторы системных событий свёрнуты так же, как на экране.
//
// Размер ограничен (ревью 12.11): PDF собирается внутри срока письма, а вёрстка react-pdf растёт
// быстрее числа строк (600 строк — около 6 с локально). Поэтому:
//   1. подсказки о нехватке данных без решения (`info`, например «нет цены» на каждую заправку)
//      строками не печатаются — только числом по видам под заголовком;
//   2. строк больше SOFT_CAP — «В порядке» без комментария показаны у человека одним числом;
//   3. строк больше HARD_CAP — печатаем по порядку блоков до HARD_CAP и честно говорим, сколько
//      осталось. Люди с нарушениями стоят первыми, поэтому нарушения режутся последними.
import { ruleNameKey } from "./findings-query";
import { eventActorName, normalizeStatus, type FindingVerdict } from "./month";
import { collapseSystemRepeats, isSystemEvent } from "./month-text";
import { personLine, type PeopleDirectory, type PersonLine } from "./month-summary-screen";
import type { SummaryPerson } from "./month-summary";
import type { FindingRow } from "./findings-query";
import type { BlockOwner } from "./person-blocks";
import type { FuelAuditMonthEvent } from "@/types/database";

export type ReportRow = {
  finding: FindingRow;
  verdict: FindingVerdict;
  /** Госномер машины замечания; машины нет или её удалили — null. */
  plate: string | null;
  /** Номер карты: из реестра, иначе из выписки (`details.card`); нет — null. */
  card: string | null;
  /**
   * Кто вынес решение: имя; `former` — подпись есть, а человека в команде больше нет; null —
   * решения нет или его вернул пересчёт (подписи у такого решения нет и на экране).
   */
  decidedBy: string | "former" | null;
  /** Момент решения; у замечания без решения — null. */
  decidedAt: string | null;
  /** Комментарий аудитора как есть (без перевода и правки); пустой — null. */
  comment: string | null;
};

export type ReportBlock = {
  key: string;
  /** Подпись блока — тем же правилом, что «С кем говорить» (`personTitle`). */
  line: PersonLine;
  /** Блок из «С кем говорить» (есть нарушения в итоге). */
  withViolations: boolean;
  rows: ReportRow[];
  /** «В порядке» без комментария, показанные числом (мягкий предел); 0 — строки нет. */
  okHidden: number;
};

export type ReportJournalRow = {
  event: FuelAuditMonthEvent;
  /** Событие записала система: подпись «автоматически». */
  system: boolean;
  /** Подпись человека; null у события человека — «бывший сотрудник». */
  actor: string | null;
};

export type SummaryReport = {
  blocks: ReportBlock[];
  /** Сколько строк замечаний напечатано (счётчик заголовка блока 8). */
  printed: number;
  /** Без решения всего; из них подсказок о нехватке данных (`info`) — они строками не печатаются. */
  open: number;
  openInfo: number;
  /** Подсказки без решения по видам (ключ названия правила), частые первыми. */
  infoByRule: { key: string; n: number }[];
  /** Сработал мягкий предел и хоть одно «В порядке» без комментария показано числом у человека. */
  softCapped: boolean;
  /** Сработал жёсткий предел: напечатано `shown` из `total` строк; null — напечатано всё. */
  hardCap: { shown: number; total: number } | null;
  /** «Больше не актуально» — не напечатаны. */
  gone: number;
  journal: ReportJournalRow[];
  /** Машина → госномер: строки журнала без номера в событии. */
  plates: ReadonlyMap<string, string>;
};

export type ReportInput = {
  /** Находки ЭТОГО месяца, как их считает загрузчик (включая ушедшие). */
  findings: readonly FindingRow[];
  /** Чей блок у находки — то же правило, что у шага «Находки» (`findingOwners`). */
  owners: ReadonlyMap<string, BlockOwner>;
  /** Блоки «С кем говорить» по порядку (`model.people.shown` + `hidden`). */
  people: readonly PersonLine[];
  directory: PeopleDirectory;
  /** id пользователя → имя в команде компании (`actorNames`). */
  names: ReadonlyMap<string, string>;
  /** События журнала месяца. */
  events: readonly FuelAuditMonthEvent[];
};

/** Больше строк — «В порядке» без комментария показываем числом: решение без слов строки не стоит. */
export const SOFT_CAP = 200;
/** Строк не больше этого: 300 строк вёрстки — около 1,5 с локально, внутри срока письма. */
export const HARD_CAP = 300;

const VERDICT_ORDER: Record<FindingVerdict, number> = { violation: 0, open: 1, wrong_vehicle: 2, ok: 3 };
const KIND_ORDER: Record<PersonLine["kind"], number> = { person: 0, card: 1, vehicle: 2, other: 3 };
// Локаль порядка фиксирована, как у блоков шага «Находки»: список не перестраивается от языка.
const COLLATOR = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

function detailsString(f: FindingRow, key: string): string {
  const raw = (f.details as Record<string, unknown> | null)?.[key];
  return typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** День находки для порядка: дата заправки из `details`, иначе начало периода, иначе первый показ. */
export function reportSortDate(f: FindingRow): string {
  const day = detailsString(f, "date");
  if (ISO_DAY.test(day)) return day;
  return f.period_from ?? f.first_seen_at;
}

/** Подпись блока, если его нет в «С кем говорить»: владелец → блок итога без нарушений. */
function ownerPerson(owner: BlockOwner, rows: readonly FindingRow[]): SummaryPerson {
  const cardIds = [...new Set(rows.map((f) => f.card_id).filter((x): x is string => Boolean(x)))];
  const vehicleIds = [...new Set(rows.map((f) => f.vehicle_id).filter((x): x is string => Boolean(x)))];
  const base = { key: owner.key, cardIds, vehicleIds, violations: 0, fills: 0, liters: 0, netEur: 0, streak: 1, findingIds: rows.map((f) => f.id) };
  switch (owner.kind) {
    case "person": return { ...base, kind: "person", refId: owner.employeeId, cardNumber: null };
    case "card": return { ...base, kind: "card", refId: owner.cardId, cardNumber: owner.cardId ? null : owner.number || null };
    case "vehicle": return { ...base, kind: "vehicle", refId: owner.vehicleId, cardNumber: null };
    default: return { ...base, kind: "other", refId: null, cardNumber: null };
  }
}

function sortText(line: PersonLine): string {
  if (line.kind === "person") return line.title ?? "";
  if (line.kind === "card") return line.cards[0] ?? "";
  if (line.kind === "vehicle") return line.plates[0] ?? "";
  return "";
}

export function buildSummaryReport(input: ReportInput): SummaryReport {
  const { directory } = input;
  // Нарушение из итога остаётся в том блоке, где его посчитал «С кем говорить»: блоки 4 и 8 не расходятся.
  const violationOwner = new Map<string, string>();
  for (const p of input.people) for (const id of p.findingIds) violationOwner.set(id, p.key);
  const peopleOrder = new Map(input.people.map((p, i) => [p.key, i]));
  const peopleByKey = new Map(input.people.map((p) => [p.key, p]));

  const live = input.findings.filter((f) => !f.resolved_gone);
  const gone = input.findings.length - live.length;
  const isOpen = (f: FindingRow) => normalizeStatus(f.status) === "open";
  // Подсказки без решения — не решения, а нехватка данных: только числом по видам.
  const hint = (f: FindingRow) => isOpen(f) && f.severity === "info";
  const hints = live.filter(hint);
  const infoCounts = new Map<string, number>();
  for (const f of hints) infoCounts.set(ruleNameKey(f), (infoCounts.get(ruleNameKey(f)) ?? 0) + 1);
  const infoByRule = [...infoCounts].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  const candidates = live.filter((f) => !hint(f));

  const groups = new Map<string, { owner: BlockOwner | null; rows: FindingRow[] }>();
  for (const f of candidates) {
    const fixed = violationOwner.get(f.id);
    const owner = fixed ? null : (input.owners.get(f.id) ?? { kind: "other" as const, key: "other" as const });
    const key = fixed ?? owner!.key;
    const g = groups.get(key) ?? { owner, rows: [] };
    g.rows.push(f);
    groups.set(key, g);
  }

  const toRow = (f: FindingRow): ReportRow => {
    const verdict = normalizeStatus(f.status);
    const decided = verdict !== "open";
    const comment = (f.note ?? "").trim();
    return {
      finding: f,
      verdict,
      plate: f.vehicle_id ? (directory.plates.get(f.vehicle_id) ?? null) : null,
      card: (f.card_id ? directory.cards.get(f.card_id) : undefined) ?? (detailsString(f, "card") || null),
      // Подпись — только у решения человека; ушедшего из команды называем так же, как экран.
      decidedBy: decided && f.status_by ? (input.names.get(f.status_by)?.trim() || "former") : null,
      decidedAt: decided ? f.status_at : null,
      comment: comment || null,
    };
  };
  const byVerdictThenDate = (a: ReportRow, b: ReportRow) =>
    VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict]
    || reportSortDate(a.finding).localeCompare(reportSortDate(b.finding))
    || a.finding.id.localeCompare(b.finding.id);

  const overSoft = candidates.length > SOFT_CAP;
  const blocks: ReportBlock[] = [...groups.entries()].map(([key, g]) => {
    const known = peopleByKey.get(key);
    // Человек из «С кем говорить» мог получить и замечания без нарушения: блок тот же, подпись та же.
    const line = known ?? personLine(ownerPerson(g.owner ?? { kind: "other", key: "other" }, g.rows), directory, new Map(), new Map());
    const all = g.rows.map(toRow).sort(byVerdictThenDate);
    const silentOk = (r: ReportRow) => overSoft && r.verdict === "ok" && !r.comment;
    const rows = all.filter((r) => !silentOk(r));
    return { key, line, withViolations: Boolean(known), rows, okHidden: all.length - rows.length };
  });
  blocks.sort((a, b) => {
    if (a.withViolations !== b.withViolations) return a.withViolations ? -1 : 1;
    if (a.withViolations) return (peopleOrder.get(a.key) ?? 0) - (peopleOrder.get(b.key) ?? 0);
    const byKind = KIND_ORDER[a.line.kind] - KIND_ORDER[b.line.kind];
    if (byKind !== 0) return byKind;
    const ta = sortText(a.line);
    const tb = sortText(b.line);
    // Без подписи (стёрт, номер не прочитался) — после подписанных своего вида.
    if (Boolean(ta) !== Boolean(tb)) return ta ? -1 : 1;
    return COLLATOR.compare(ta, tb) || a.key.localeCompare(b.key);
  });

  // Жёсткий предел: по порядку блоков до HARD_CAP строк; блок, до которого очередь не дошла, не печатается.
  const total = blocks.reduce((a, b) => a + b.rows.length, 0);
  let left = HARD_CAP;
  const kept: ReportBlock[] = [];
  for (const b of blocks) {
    if (left <= 0) break;
    const rows = b.rows.slice(0, left);
    left -= rows.length;
    kept.push(rows.length === b.rows.length ? b : { ...b, rows });
  }
  const printed = kept.reduce((a, b) => a + b.rows.length, 0);

  const openRows = live.filter(isOpen);
  const journal = collapseSystemRepeats(input.events).map((event) => ({
    event,
    system: isSystemEvent(event),
    actor: isSystemEvent(event) ? null : eventActorName(event, input.names),
  }));

  return {
    blocks: kept,
    printed,
    open: openRows.length,
    openInfo: hints.length,
    infoByRule,
    // Строку под заголовком пишем, только если что-то действительно показано числом.
    softCapped: blocks.some((b) => b.okHidden > 0),
    hardCap: total > HARD_CAP ? { shown: printed, total } : null,
    gone,
    journal,
    plates: directory.plates,
  };
}
