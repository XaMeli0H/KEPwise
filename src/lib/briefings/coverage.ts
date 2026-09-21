// src/lib/briefings/coverage.ts — карта покрытия (§ 3.1 спека библиотеки):
// кто из работающих по какой обязательной теме закрыт, а по какой нет.
//
// Чистая логика, без I/O: сегодняшний день приходит параметром (его считает
// вызывающий гард через `todayIn(session.organization.timezone)`), часы никто
// не читает. Сами правила охвата НЕ дублируются — статус, цикл и срок берутся
// у `rules.ts` (`lastCoverage` / `briefingStatus` / `cycleMonths` /
// `nextDueOn`). Разойдись эти два места, экран начнёт спорить с блоком долгов
// и с напоминаниями о судьбе одного и того же человека.
import { MANDATORY_CATEGORIES, repeatsAnnually } from "./presets";
import {
  addDays,
  briefingStatus,
  cycleMonths,
  lastCoverage,
  nextDueOn,
  worksOn,
  type BriefingEmployee,
  type CoverageCandidate,
} from "./rules";
import type { BriefingCategory, JobRole } from "@/types/database";

/**
 * Группа строк в таблице. Должностей десять, и десять подзаголовков на экране
 * читать невозможно: человек ищет «водители», «мастерская», «офис». Склад и
 * механик — одна мастерская (у них общий годовой вариант материала),
 * остальные — офис.
 */
export type CoverageBucket = "driver" | "workshop" | "office";

export const COVERAGE_BUCKET_ORDER: CoverageBucket[] = ["driver", "workshop", "office"];

export function bucketOf(role: JobRole): CoverageBucket {
  // Vorarbeiter — с водителями: тот же годовой материал (template-library).
  if (role === "driver" || role === "foreman") return "driver";
  if (role === "mechanic" || role === "warehouse") return "workshop";
  return "office";
}

export type CoverageStatus = "ok" | "due_soon" | "overdue" | "never";

/** Одна клетка таблицы: одна тема у одного человека. */
export interface CoverageCell {
  category: BriefingCategory;
  status: CoverageStatus;
  /** Дата последней засчитанной подписи (YYYY-MM-DD) или null. */
  lastOn: string | null;
  /**
   * Когда истекает. Есть только у годовой темы с подписью: у разовой срока нет
   * вовсе (§ 3.1 и `briefingStatus`), у «никогда» его считать не от чего.
   */
  nextDueOn: string | null;
  /**
   * Что делать по клетке: `run` — провести (годовая тема), `hire` — оформить
   * при приёме (разовая). Это не одно и то же действие: разовые три темы
   * заводятся приёмным потоком в карточке человека, а не общей ведомостью.
   */
  action: "run" | "hire";
}

/** Строка таблицы: один работающий сотрудник и четыре клетки. */
export interface CoverageRowOut {
  employeeId: string;
  jobRole: JobRole;
  bucket: CoverageBucket;
  /** Клетки в порядке `MANDATORY_CATEGORIES` — колонки таблицы совпадают у всех строк. */
  cells: CoverageCell[];
  /** Худшее состояние по строке — им сортируется список и красится карточка на телефоне. */
  worst: CoverageStatus;
}

/** Итог по колонке: сколько человек в каждом состоянии. */
export interface CoverageTotal {
  category: BriefingCategory;
  ok: number;
  due_soon: number;
  overdue: number;
  never: number;
}

export interface CoverageMap {
  today: string;
  /** Только работающие на `today` (архив и ещё не вышедшие отсеяны `worksOn`). */
  rows: CoverageRowOut[];
  totals: CoverageTotal[];
}

/** Порядок «сначала то, что горит»: просрочен → никогда → скоро → в порядке. */
const SEVERITY: Record<CoverageStatus, number> = { overdue: 0, never: 1, due_soon: 2, ok: 3 };

/**
 * Карта покрытия на дату `today`.
 *
 * `employees` — весь штат (архивные и будущие тоже: их отсеет `worksOn`, чтобы
 * правило «кто работает» жило в одном месте с составом ведомости).
 * `coverageRows` — сырые кандидаты join'а участник × ведомость, БЕЗ
 * предварительной фильтрации: что считается охватом, решает `isCountedCoverage`
 * внутри `lastCoverage`.
 */
export function coverageMap(
  employees: BriefingEmployee[],
  coverageRows: CoverageCandidate[],
  today: string,
): CoverageMap {
  const working = employees.filter((e) => worksOn(e, today));

  // Раскладываем строки охвата по сотрудникам один раз: при шестидесяти людях и
  // нескольких годах ведомостей фильтр внутри двойного цикла превращается в
  // тысячи проходов по одному и тому же массиву.
  const byEmployee = new Map<string, CoverageCandidate[]>();
  for (const row of coverageRows) {
    const list = byEmployee.get(row.employee_id);
    if (list) list.push(row);
    else byEmployee.set(row.employee_id, [row]);
  }

  const totals: CoverageTotal[] = MANDATORY_CATEGORIES.map((category) => ({
    category,
    ok: 0,
    due_soon: 0,
    overdue: 0,
    never: 0,
  }));
  const totalOf = new Map(totals.map((t) => [t.category, t]));

  const rows: CoverageRowOut[] = working.map((e) => {
    const mine = byEmployee.get(e.id) ?? [];
    const cells = MANDATORY_CATEGORIES.map<CoverageCell>((category) => {
      const last = lastCoverage(mine, category);
      const status = briefingStatus(last, today);
      // Цикл берём из строки ведомости (он зафиксирован на момент инструктажа —
      // у несовершеннолетнего там 6), а без подписи — из возраста на сегодня.
      const months = last?.cycle_months ?? cycleMonths(e, today);
      totalOf.get(category)![status] += 1;
      return {
        category,
        status,
        lastOn: last?.briefing_date ?? null,
        nextDueOn: last && repeatsAnnually(category) ? nextDueOn(last.briefing_date, months) : null,
        action: repeatsAnnually(category) ? "run" : "hire",
      };
    });
    const worst = cells.reduce<CoverageStatus>(
      (acc, c) => (SEVERITY[c.status] < SEVERITY[acc] ? c.status : acc),
      "ok",
    );
    return { employeeId: e.id, jobRole: e.job_role, bucket: bucketOf(e.job_role), cells, worst };
  });

  rows.sort((a, b) => {
    const byBucket = COVERAGE_BUCKET_ORDER.indexOf(a.bucket) - COVERAGE_BUCKET_ORDER.indexOf(b.bucket);
    if (byBucket !== 0) return byBucket;
    const bySeverity = SEVERITY[a.worst] - SEVERITY[b.worst];
    if (bySeverity !== 0) return bySeverity;
    return a.employeeId < b.employeeId ? -1 : a.employeeId > b.employeeId ? 1 : 0;
  });

  return { today, rows, totals };
}

/** Один человек, у которого годовой цикл кончается в ближайшие N дней. */
export interface DueWithinEntry {
  employeeId: string;
  category: BriefingCategory;
  /** День, когда истекает (YYYY-MM-DD). */
  dueOn: string;
}

/**
 * Кому годовой инструктаж истекает в ближайшие `days` дней — материал для
 * строки напоминания «Годовой инструктаж: N человек до <дата>».
 *
 * Просроченные сюда НЕ входят: их цикл уже кончился, о них говорит отдельная
 * красная строка, и смешать их с «истекает» значило бы обещать срок, которого
 * уже нет. Разовые темы срока не имеют и не участвуют вовсе.
 */
export function dueWithin(map: CoverageMap, days: number): DueWithinEntry[] {
  const limit = addDays(map.today, days);
  const out: DueWithinEntry[] = [];
  for (const row of map.rows) {
    for (const cell of row.cells) {
      if (!cell.nextDueOn) continue;
      if (cell.nextDueOn < map.today || cell.nextDueOn > limit) continue;
      out.push({ employeeId: row.employeeId, category: cell.category, dueOn: cell.nextDueOn });
    }
  }
  out.sort((a, b) => (a.dueOn === b.dueOn ? (a.employeeId < b.employeeId ? -1 : 1) : a.dueOn < b.dueOn ? -1 : 1));
  return out;
}
