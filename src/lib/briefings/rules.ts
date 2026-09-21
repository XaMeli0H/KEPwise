// src/lib/briefings/rules.ts — состав, цикл и охват годового инструктажа
// (Jahresunterweisung, § 12 ArbSchG, § 4 DGUV Vorschrift 1). Чистая логика,
// без I/O: даты приходят параметром, часы никто не читает. ISO-строки
// YYYY-MM-DD сравниваются лексикографически — совпадает с календарём.
import { MANDATORY_CATEGORIES, repeatsAnnually } from "./presets";
import type {
  BriefingCategory,
  BriefingParticipantStatus,
  BriefingStatus,
  Employee,
  JobRole,
  StaffBriefing,
} from "@/types/database";

export type BriefingEmployee = Pick<
  Employee,
  "id" | "job_role" | "is_active" | "birth_date" | "employed_since" | "internship_started_on" | "employed_until" | "archived_at"
>;

/**
 * Сырая строка-кандидат от слоя данных: join `StaffBriefingParticipant` ×
 * `StaffBriefing` без предварительного отбора — обе статусные колонки
 * ОБЯЗАТЕЛЬНЫ. Фильтр «что вообще считается охватом» — не соглашение с
 * вызывающей стороной, а код: `isCountedCoverage`, вызываемый изнутри
 * `lastCoverage`. Передать неотфильтрованный `pending`/`absent`/`voided`
 * участника или строку из `draft`/`annulled` инструктажа — безопасно: он
 * просто не будет учтён.
 */
export interface CoverageCandidate {
  employee_id: string;
  category: BriefingCategory;
  briefing_date: string;
  cycle_months: 6 | 12;
  participant_status: BriefingParticipantStatus;
  briefing_status: BriefingStatus;
}

/**
 * Результат `lastCoverage` — то немногое, что нужно `briefingStatus`: дата,
 * цикл, категория. `employee_id` не обязателен, поскольку `briefingStatus`
 * его не читает.
 */
export interface CoverageRow {
  employee_id?: string;
  category: BriefingCategory;
  briefing_date: string;
  cycle_months: 6 | 12;
}

/**
 * Единственное место, где решается, что считается охватом: подпись
 * (`signed` или `paper`) под инструктажем, который закрыт (`closed`).
 * `pending`, `absent`, `voided` — не участие; `draft`/`annulled` инструктаж —
 * не событие охвата, даже если у участника стоит `signed`/`paper` (при
 * аннулировании подписи остаются рядом как улика, но перестают считаться).
 */
export function isCountedCoverage(participantStatus: BriefingParticipantStatus, briefingStatus: BriefingStatus): boolean {
  return (participantStatus === "signed" || participantStatus === "paper") && briefingStatus === "closed";
}

export type ClosableBriefing = Pick<StaffBriefing, "category" | "delivery_mode" | "comprehension_checked" | "questions_logged">;

const DAY_MS = 86_400_000;

/**
 * iso + n дней, в UTC (без чтения текущего времени). Экспортируется, чтобы
 * карта покрытия считала окно «истекает в ближайшие 30 дней» ТОЙ ЖЕ
 * арифметикой, что и `briefingStatus` — своя копия расходится на границе
 * месяца и даёт жёлтую строку на день раньше или позже экрана.
 */
export function addDays(iso: string, n: number): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return new Date(t + n * DAY_MS).toISOString().slice(0, 10);
}

/** iso + months, день клампится к последнему дню месяца (31.08 + 6 = 28/29.02). */
function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12; // 0-11
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

/** Раньшая из двух дат (или единственная непустая, или null). */
function earliest(a: string | null, b: string | null): string | null {
  if (a && b) return a < b ? a : b;
  return a ?? b ?? null;
}

/**
 * «Работает на эту дату» — как на доске Tourenplanung (`src/lib/tourenplanung/board.ts`):
 * не архивирован, активен, `employed_until` пуст либо не раньше даты, и начал
 * не позже даты (начало — ранняя из `employed_since`/`internship_started_on`).
 * Если обеих дат нет — считается работающим: у импорта дата контракта часто
 * пуста, а § 12 ArbSchG требует инструктировать того, кто работает, а не того,
 * у кого заполнена колонка.
 */
export function worksOn(e: BriefingEmployee, date: string): boolean {
  if (!e.is_active || e.archived_at) return false;
  if (e.employed_until && e.employed_until < date) return false;
  const start = earliest(e.employed_since, e.internship_started_on);
  if (start && start > date) return false;
  return true;
}

/**
 * Кто попадает в список инструктажа по должностям на дату, и кто не попал —
 * с причиной: не работает на эту дату, или должность не из списка.
 */
export function participantsFor(
  employees: BriefingEmployee[],
  jobRoles: JobRole[],
  date: string,
): {
  included: { employee_id: string; job_role: JobRole; cycle_months: 6 | 12 }[];
  excluded: { employee_id: string; reason: "not_working" | "other_role" }[];
} {
  const included: { employee_id: string; job_role: JobRole; cycle_months: 6 | 12 }[] = [];
  const excluded: { employee_id: string; reason: "not_working" | "other_role" }[] = [];
  for (const e of employees) {
    if (!worksOn(e, date)) {
      excluded.push({ employee_id: e.id, reason: "not_working" });
      continue;
    }
    if (!jobRoles.includes(e.job_role)) {
      excluded.push({ employee_id: e.id, reason: "other_role" });
      continue;
    }
    included.push({ employee_id: e.id, job_role: e.job_role, cycle_months: cycleMonths(e, date) });
  }
  return { included, excluded };
}

/**
 * Цикл инструктажа: до 18 лет на дату инструктажа — полгода (§ 29 Abs. 2
 * JArbSchG), иначе год. Без даты рождения — год (нет данных, чтобы сократить
 * цикл).
 */
export function cycleMonths(e: BriefingEmployee, date: string): 6 | 12 {
  if (!e.birth_date) return 12;
  const turns18On = addMonthsClamped(e.birth_date, 18 * 12);
  return turns18On <= date ? 12 : 6;
}

/** Следующий срок: from + months, день зажат в конец месяца. */
export function nextDueOn(from: string, months: 6 | 12): string {
  return addMonthsClamped(from, months);
}

/**
 * Последняя (по `briefing_date`) строка охвата нужной категории. Сам
 * отбирает, что считается охватом (`isCountedCoverage`) — `rows` не обязаны
 * быть предварительно отфильтрованы вызывающей стороной.
 */
export function lastCoverage(rows: CoverageCandidate[], category: BriefingCategory): CoverageRow | null {
  let best: CoverageCandidate | null = null;
  for (const r of rows) {
    if (r.category !== category) continue;
    if (!isCountedCoverage(r.participant_status, r.briefing_status)) continue;
    if (!best || r.briefing_date > best.briefing_date) best = r;
  }
  return best;
}

/**
 * Статус охвата на сегодня: `never` без единой валидной подписи, `overdue`
 * после срока, `due_soon` в последние 30 дней до срока, иначе `ok`.
 *
 * У разовой темы (защита данных, равное обращение, документы при себе — их
 * проводят при приёме) срока нет вовсе: подпись есть — `ok` навсегда. Считать
 * ей год значило бы требовать повтора, которого закон не просит; отсутствие
 * подписи при этом остаётся пропуском (`never`), приём на работу без этих тем
 * не закрыт.
 */
export function briefingStatus(last: CoverageRow | null, today: string): "ok" | "due_soon" | "overdue" | "never" {
  if (!last) return "never";
  if (!repeatsAnnually(last.category)) return "ok";
  const due = nextDueOn(last.briefing_date, last.cycle_months);
  if (today > due) return "overdue";
  if (today >= addDays(due, -30)) return "due_soon";
  return "ok";
}

/**
 * Можно ли закрыть инструктаж. Порядок проверок: формат выбран → опасные
 * вещества требуют очного формата (§ 14 Abs. 2 GefStoffV) → дистанционный
 * формат требует обеих галочек понимания → ни одного `pending` → хотя бы
 * один участник не отменён. Коды — ключи i18n (Task 9).
 */
export function canClose(
  b: ClosableBriefing,
  rows: { status: BriefingParticipantStatus }[],
): { ok: true } | { ok: false; code: string } {
  if (!b.delivery_mode) return { ok: false, code: "briefingProofIncomplete" };
  if (b.category === "gefahrstoffe" && b.delivery_mode !== "praesenz") {
    return { ok: false, code: "briefingOralRequired" };
  }
  if (b.delivery_mode !== "praesenz" && (!b.comprehension_checked || !b.questions_logged)) {
    return { ok: false, code: "briefingProofIncomplete" };
  }
  if (rows.some((r) => r.status === "pending")) {
    return { ok: false, code: "briefingParticipantsPending" };
  }
  if (!rows.some((r) => r.status !== "voided")) {
    return { ok: false, code: "briefingNoParticipants" };
  }
  return { ok: true };
}

/**
 * Разрывы охвата на сегодня среди работающих сотрудников: `never` ни разу не
 * инструктированы, `overdue` просрочены, `dueSoon` в пределах 30 дней,
 * `uncoveredRoles` — должности работающих сотрудников, для которых ни разу не
 * было закрытого инструктажа (ни один `briefings.status === "closed"` не
 * включал эту должность) — отдельная проблема от `never`: там дело в
 * человеке, здесь — в самой должности.
 *
 * Четыре обязательные темы годового цикла (`MANDATORY_CATEGORIES`) считаются
 * по КАЖДОМУ работающему, даже если фирма не проводила их ни разу: они
 * обязательны по закону для всех, а не только для должностей, попавших в
 * прошлые ведомости. Для остальных тем правило прежнее — тема, которой не
 * было, в расчёт не идёт.
 */
export function coverageGaps(
  employees: BriefingEmployee[],
  rows: CoverageCandidate[],
  briefings: {
    category: BriefingCategory;
    job_roles: JobRole[];
    status: BriefingStatus;
    /** Приёмная ведомость — на одного человека (миграция 155). */
    hire_employee_id?: string | null;
  }[],
  today: string,
): { never: string[]; overdue: string[]; dueSoon: string[]; uncoveredRoles: JobRole[] } {
  const active = employees.filter((e) => worksOn(e, today));
  // Приёмная ведомость не говорит ничего обо всей фирме: она заведена на одного
  // человека, и её должность попала туда лишь потому, что колонка обязательна.
  // Если считать её наравне с ролевой, один инструктаж одному новичку и гасит
  // строку «по этой должности не было ни одного инструктажа» для всех, и
  // начинает требовать свою тему со всех сотрудников этой должности — две
  // неверные цифры в разные стороны в том самом отчёте, которым фирма
  // отчитывается на проверке. Сама подпись новичка при этом не теряется: охват
  // считается по строкам участников (`rows`), а не по этому списку.
  const closed = briefings.filter((b) => b.status === "closed" && !b.hire_employee_id);

  const rolesCovered = new Set<JobRole>();
  for (const b of closed) for (const r of b.job_roles) rolesCovered.add(r);

  const activeRoles = new Set(active.map((e) => e.job_role));
  const uncoveredRoles = [...activeRoles].filter((r) => !rolesCovered.has(r));

  const never = new Set<string>();
  const overdue = new Set<string>();
  const dueSoon = new Set<string>();

  for (const e of active) {
    // Обязательные темы спрашиваются с каждого работающего всегда. Прежде здесь
    // стояло `if (!rolesCovered.has(e.job_role)) continue` — должность, по
    // которой не было ни одного инструктажа, выпадала из счёта целиком. Для
    // своих тем это верно (о них говорит uncoveredRoles), для обязательных —
    // нет: фирма, не проводившая AGG ни разу, выглядела бы чистой.
    const categories = new Set<BriefingCategory>(MANDATORY_CATEGORIES);
    for (const b of closed) if (b.job_roles.includes(e.job_role)) categories.add(b.category);

    for (const category of categories) {
      const empRows = rows.filter((r) => r.employee_id === e.id && r.category === category);
      const status = briefingStatus(lastCoverage(empRows, category), today);
      if (status === "never") never.add(e.id);
      else if (status === "overdue") overdue.add(e.id);
      else if (status === "due_soon") dueSoon.add(e.id);
    }
  }

  return { never: [...never], overdue: [...overdue], dueSoon: [...dueSoon], uncoveredRoles };
}
