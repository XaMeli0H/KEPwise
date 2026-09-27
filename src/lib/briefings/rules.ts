// src/lib/briefings/rules.ts — состав, цикл и охват годового инструктажа
// (Jahresunterweisung, § 12 ArbSchG, § 4 DGUV Vorschrift 1). Чистая логика,
// без I/O: даты приходят параметром, часы никто не читает. ISO-строки
// YYYY-MM-DD сравниваются лексикографически — совпадает с календарём.
import { mandatoryFor, repeatsAnnually } from "./presets";
import { variantForJobRole } from "./template-library";
import type {
  BriefingCategory,
  BriefingParticipantMode,
  BriefingParticipantStatus,
  BriefingStatus,
  BriefingTemplateVariant,
  Employee,
  JobRole,
  StaffBriefing,
} from "@/types/database";

/**
 * Отсрочка темы 8 (ежегодный инструктаж водителя доставки) — ответ владельца
 * 28.09, п. 5. Тема появилась в программе 28.09.2026, и у всех водителей её
 * ещё нет: красная строка с первого дня значила бы «вы нарушили закон» у
 * каждой фирмы разом, хотя провести новый инструктаж всем водителям за день
 * нельзя. Поэтому до этой даты ВКЛЮЧИТЕЛЬНО отсутствие темы 8 — жёлтое («скоро
 * срок»), со следующего дня — красное. Дата сравнивается с «сегодня» в поясе
 * организации (`todayIn`), а не UTC: в Берлине 1 января наступает в 23:00 UTC.
 * Поменять срок — поменять эту строку; больше она нигде не записана.
 */
export const FAHRER_JAHR_DEFERRAL_UNTIL = "2026-12-31";

export type BriefingEmployee = Pick<
  Employee,
  "id" | "job_role" | "is_active" | "birth_date" | "employed_since" | "internship_started_on" | "employed_until" | "archived_at"
> & {
  /**
   * С какого дня человек в нынешней должности (200, триггер при смене
   * `job_role`). `null`/нет — смены не было после выпуска: первый год темы 8
   * считается от начала работы.
   */
  job_role_since?: string | null;
};

/**
 * Черновик старше этого числа дней (по дате ведомости) — «забытый» (DT1): его
 * не предлагают «Продолжить», люди из него не блокируются чипом «в незакрытой
 * ведомости», а экран подсказывает аннулировать его. Два месяца — дольше любой
 * честной паузы между беседой и сбором подписей.
 */
export const STALE_DRAFT_DAYS = 60;

export function isStaleDraft(briefingDate: string, today: string): boolean {
  return briefingDate < addDays(today, -STALE_DRAFT_DAYS);
}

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
  /**
   * Бланк, по которому учили (200): у Gesamtunterweisung — вариант ведомости,
   * а если он неизвестен (старая ведомость без образца) — вариант по должности
   * участника НА МОМЕНТ инструктажа (`toCoverageCandidate`). `''`/нет поля —
   * вариант не важен или не известен: такая подпись засчитывается любой
   * должности.
   */
  variant?: BriefingTemplateVariant;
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
  variant?: BriefingTemplateVariant;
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
 * «Можно выбрать поимённо» на дату ведомости (режим «Сотрудники», § 4.4 спека):
 * не в архиве, активен, не уволен раньше этой даты. В отличие от `worksOn`,
 * дата начала работы в будущем НЕ исключает: § 12 ArbSchG требует инструктажа
 * ДО начала работы, и новичка, принятого с первого числа следующего месяца,
 * проводят заранее (тот же довод, что у приёмного потока).
 */
export function eligibleFor(e: BriefingEmployee, date: string): boolean {
  if (!e.is_active || e.archived_at) return false;
  if (e.employed_until && e.employed_until < date) return false;
  return true;
}

/** Начал ли человек работать к этой дате — для чипа «выходит с …». */
export function startsAfter(e: BriefingEmployee, date: string): string | null {
  const start = earliest(e.employed_since, e.internship_started_on);
  return start && start > date ? start : null;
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
 * Какой бланк засчитывается человеку этой должности по теме. Сейчас варианты
 * есть только у Gesamtunterweisung (доставка / мастерская / офис): ответ
 * владельца 28.09, п. 6 — сменил должность, и подпись под бланком прежней
 * должности уже не в счёт (§ 12 Abs. 1 ArbSchG, «Veränderungen im
 * Aufgabenbereich»). `''` — вариант не важен (тема без вариантов или должность
 * «другое», для которой бланк выбирают руками).
 */
export function requiredVariant(category: BriefingCategory, role: JobRole): BriefingTemplateVariant {
  return category === "gesamtunterweisung" ? variantForJobRole(role) : "";
}

/**
 * Последняя засчитанная подпись по теме для человека этой должности — то же,
 * что `lastCoverage`, плюс правило бланка (`requiredVariant`). Подпись с
 * неизвестным вариантом (`''`) засчитывается: у старой ведомости его не узнать,
 * и отбирать у человека подпись из-за нашего незнания нельзя.
 */
export function lastCoverageFor(
  rows: CoverageCandidate[],
  category: BriefingCategory,
  role: JobRole,
): CoverageRow | null {
  const need = requiredVariant(category, role);
  if (!need) return lastCoverage(rows, category);
  return lastCoverage(
    rows.filter((r) => !r.variant || r.variant === need),
    category,
  );
}

export type TopicStatus = "ok" | "due_soon" | "overdue" | "never";

/**
 * Состояние одной обязательной темы у одного человека — единое правило для
 * карты покрытия, долгов, напоминаний и карточки сотрудника.
 *
 * Сверх `briefingStatus` здесь два правила, которым нужен сам человек:
 *   • бланк по должности (`lastCoverageFor`);
 *   • тема 8 без подписи — не сразу красная: первый раз её проводят в течение
 *     первого года работы (ответ владельца 28.09, п. 3), а у всех, кто работал
 *     до выпуска, — до `FAHRER_JAHR_DEFERRAL_UNTIL` (п. 5). До срока она
 *     жёлтая («скоро срок» с датой), после — красная, как любая тема без
 *     подписи.
 *
 * `dueOn` — до какого дня действует подпись (или когда истекает срок первого
 * проведения у темы 8); у разовой темы и у «никогда» — `null`.
 */
export interface TopicState {
  status: TopicStatus;
  last: CoverageRow | null;
  dueOn: string | null;
  /**
   * Подпись есть, но под бланком ДРУГОЙ должности (DT3, ответ владельца 6):
   * «Подписан другой бланк — провести по своему». Считается как годовой долг
   * (`overdue`), не как «никогда» и не как новичок: `last` несёт ту подпись,
   * поэтому приёмный поток её не заводит заново.
   */
  otherForm?: boolean;
  /**
   * Тема 8 без подписи в первый год работы в должности водителя (DT5): до 30
   * дней до конца года — спокойное «провести до …» (`ok`, без цвета), потом
   * жёлтое, после — красное.
   */
  firstDue?: boolean;
}

/**
 * С какого дня считается первый год темы 8: начало работы, а у переведённого в
 * водители — день смены должности (`job_role_since`), если он позже.
 */
export function firstYearStart(e: BriefingEmployee): string | null {
  const start = earliest(e.employed_since, e.internship_started_on);
  const since = e.job_role_since ?? null;
  if (start && since) return since > start ? since : start;
  return since ?? start;
}

export function topicStatus(
  e: BriefingEmployee,
  rows: CoverageCandidate[],
  category: BriefingCategory,
  today: string,
): TopicState {
  const mine = rows.filter((r) => r.employee_id === e.id);
  const last = lastCoverageFor(mine, category, e.job_role);
  if (last) {
    const dueOn = repeatsAnnually(category) ? nextDueOn(last.briefing_date, last.cycle_months) : null;
    return { status: briefingStatus(last, today), last, dueOn };
  }
  // Подпись под бланком другой должности: не «никогда» (человек этот
  // инструктаж проходил), но и не в счёт — провести по своему бланку.
  if (requiredVariant(category, e.job_role)) {
    const other = lastCoverage(mine, category);
    if (other) return { status: "overdue", last: other, dueOn: null, otherForm: true };
  }
  if (category === "fahrer_jahresunterweisung") {
    const start = firstYearStart(e);
    const firstYear = start ? nextDueOn(start, 12) : null;
    if (firstYear && firstYear > FAHRER_JAHR_DEFERRAL_UNTIL) {
      // Первый год в должности кончается позже отсрочки: до последних 30 дней
      // — спокойно, потом жёлтое, после срока — красное.
      if (today > firstYear) return { status: "never", last: null, dueOn: firstYear };
      if (today >= addDays(firstYear, -30)) return { status: "due_soon", last: null, dueOn: firstYear };
      return { status: "ok", last: null, dueOn: firstYear, firstDue: true };
    }
    // Работал до выпуска темы (или первый год кончается раньше отсрочки):
    // жёлтое до 31.12.2026 включительно (ответ владельца 5), потом красное.
    return {
      status: today > FAHRER_JAHR_DEFERRAL_UNTIL ? "never" : "due_soon",
      last: null,
      dueOn: FAHRER_JAHR_DEFERRAL_UNTIL,
    };
  }
  return { status: "never", last: null, dueOn: null };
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
    /** Поимённая ведомость (200) — о должностях не говорит, как приёмная. */
    participant_mode?: BriefingParticipantMode;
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
  // Поимённая ведомость (200) — то же самое: людей выбрали по имени, и их
  // должности попали в запись только потому, что колонка обязательна.
  const closed = briefings.filter((b) => b.status === "closed" && coversRoles(b));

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
    //
    // «Обязательные» — это обязательные ДЛЯ ЕГО ДОЛЖНОСТИ (`mandatoryFor`):
    // тему 8 с офиса не спрашивают.
    const categories = new Set<BriefingCategory>(mandatoryFor(e.job_role));
    for (const b of closed) if (b.job_roles.includes(e.job_role)) categories.add(b.category);

    const empRows = rows.filter((r) => r.employee_id === e.id);
    for (const category of categories) {
      const { status } = topicStatus(e, empRows, category, today);
      if (status === "never") never.add(e.id);
      else if (status === "overdue") overdue.add(e.id);
      else if (status === "due_soon") dueSoon.add(e.id);
    }
  }

  return { never: [...never], overdue: [...overdue], dueSoon: [...dueSoon], uncoveredRoles };
}

/**
 * Говорит ли закрытая ведомость что-то о ДОЛЖНОСТЯХ фирмы. Приёмная (155) и
 * поимённая (200) — нет: в них людей выбрали по одному, а `job_roles` заполнен
 * только потому, что колонка обязательна. Одно правило на долги, карту и
 * напоминания — иначе своя тема, проведённая двум людям поимённо, начала бы
 * спрашиваться со всей их должности в одном месте и не спрашиваться в другом.
 */
export function coversRoles(b: {
  hire_employee_id?: string | null;
  participant_mode?: BriefingParticipantMode;
}): boolean {
  return !b.hire_employee_id && b.participant_mode !== "people";
}
