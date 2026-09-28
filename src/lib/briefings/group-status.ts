// src/lib/briefings/group-status.ts — цифры на кнопках групп и на карточках тем
// (спек 28.09, § 4.1–4.3). Чистая логика поверх `coverageMap`: те же клетки,
// что у карты покрытия и блока долгов на соседнем экране, — два разных ответа
// на один вопрос на соседних блоках недопустимы.
import { groupTopics } from "./groups";
import { variantForJobRole, type LibraryTopic } from "./template-library";
import type { CoverageMap } from "./coverage";
import type { JobRole } from "@/types/database";

/**
 * Счётчики на двух кнопках обзора, в ЛЮДЯХ (не в клетках): человек без трёх
 * подписей — один человек без подписи.
 *
 * Считаются из строк карточек своей группы (`topicLine` по `groupTopics`) —
 * DT10: до 28.09 кнопка Einarbeitung считала по всем категориям приёма всех
 * должностей, а карточки — по аудитории темы, и человек с должностью «другое»
 * был в цифре на кнопке, но ни в одной карточке. Слова те же, что у карточек:
 * «просрочено» и «никогда» — разные цифры, а не одна под именем «просрочено».
 *
 *   • Einarbeitung — сколько работающих без подписи хотя бы по одной карточке;
 *   • Jährliche — сколько просрочено, сколько «никогда» (у кого есть и то и
 *     другое — считается просроченным) и сколько «скоро» (остальные).
 */
export function groupCounters(map: CoverageMap): {
  /** Сколько работающих касается группа (хоть одна карточка) — 0: «Сотрудников пока нет». */
  einarbeitungTotal: number;
  jaehrlichTotal: number;
  einarbeitungWithout: number;
  jaehrlichOverdue: number;
  jaehrlichNever: number;
  jaehrlichSoon: number;
} {
  const without = new Set<string>();
  const einTotal = new Set<string>();
  for (const topic of groupTopics("einarbeitung")) {
    const line = topicLine(map, topic);
    for (const id of line.withoutIds) without.add(id);
    for (const id of line.ids) einTotal.add(id);
  }
  const jaeTotal = new Set<string>();
  const overdue = new Set<string>();
  const never = new Set<string>();
  const soon = new Set<string>();
  for (const topic of groupTopics("jaehrlich")) {
    const line = topicLine(map, topic);
    for (const id of line.ids) jaeTotal.add(id);
    for (const id of line.overdueIds) overdue.add(id);
    for (const id of line.neverIds) never.add(id);
    for (const id of line.soonIds) soon.add(id);
  }
  for (const id of overdue) never.delete(id);
  for (const id of [...overdue, ...never]) soon.delete(id);
  return {
    einarbeitungTotal: einTotal.size,
    jaehrlichTotal: jaeTotal.size,
    einarbeitungWithout: without.size,
    jaehrlichOverdue: overdue.size,
    jaehrlichNever: never.size,
    jaehrlichSoon: soon.size,
  };
}

/**
 * Кто в строке карточки. Аудитория темы из библиотеки — плюс, у офисного
 * бланка Gesamtunterweisung, должность «другое» (DT10): бланк для неё не
 * угадывается (`variantForJobRole` → ''), засчитывается любая подпись, а
 * требуется тема со всех — без этого человек был бы в долгах и на кнопке, но
 * ни в одной карточке.
 */
function inLine(topic: LibraryTopic, role: JobRole): boolean {
  if (topic.audience.includes(role)) return true;
  return topic.category === "gesamtunterweisung" && topic.variant === "office" && variantForJobRole(role) === "";
}

/** Состояние одной темы группы по работающим сотрудникам её аудитории. */
export interface TopicLine {
  /** Работающих в аудитории темы. */
  total: number;
  /** id всех, кого касается строка (их `total`). */
  ids: string[];
  /** У кого есть хоть одна засчитанная подпись по теме (бланк — по должности). */
  done: number;
  /** Без засчитанной подписи — id, имена раскрываются по нажатию. */
  withoutIds: string[];
  ok: number;
  soon: number;
  overdue: number;
  never: number;
  overdueIds: string[];
  neverIds: string[];
  soonIds: string[];
  /** Ближайший срок среди «скоро» — та же дата, что в напоминании. */
  nearest: string | null;
}

export function topicLine(map: CoverageMap, topic: LibraryTopic): TopicLine {
  const line: TopicLine = {
    total: 0,
    ids: [],
    done: 0,
    withoutIds: [],
    ok: 0,
    soon: 0,
    overdue: 0,
    never: 0,
    overdueIds: [],
    neverIds: [],
    soonIds: [],
    nearest: null,
  };
  for (const row of map.rows) {
    if (!inLine(topic, row.jobRole)) continue;
    const cell = row.cells.find((c) => c.category === topic.category);
    if (!cell || cell.status === "n_a") continue;
    line.total += 1;
    line.ids.push(row.employeeId);
    if (cell.lastOn) line.done += 1;
    else line.withoutIds.push(row.employeeId);
    if (cell.status === "ok") line.ok += 1;
    else if (cell.status === "due_soon") {
      line.soon += 1;
      line.soonIds.push(row.employeeId);
      if (cell.nextDueOn && (!line.nearest || cell.nextDueOn < line.nearest)) line.nearest = cell.nextDueOn;
    } else if (cell.status === "overdue") {
      line.overdue += 1;
      line.overdueIds.push(row.employeeId);
    } else if (cell.status === "never") {
      line.never += 1;
      line.neverIds.push(row.employeeId);
    }
  }
  return line;
}
