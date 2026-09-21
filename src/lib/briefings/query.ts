// src/lib/briefings/query.ts — чтения для годового инструктажа: список,
// карточка, ведомость подписи, охват. Без "use server" — это библиотека
// данных, вызываемая ТОЛЬКО из гардов src/lib/actions/briefings.ts.
//
// Охват — реальный join `staff_briefing_participants` × родитель
// `staff_briefings` (embedding по внешнему ключу `briefing_id`, синтаксис
// `!inner`, как в vehicle-inspection-actions.ts). Обе статусные колонки
// (`participant_status`, `briefing_status`) уходят наружу НЕТРОНУТЫМИ —
// carried finding задачи 2 → 3: слой данных не имеет права предварительно
// отфильтровать «что считается охватом», это код `isCountedCoverage` внутри
// rules.ts, вызываемый из lastCoverage/coverageGaps.
import { readAll } from "@/lib/supabase/paged";
import type { createClient } from "@/lib/supabase/server";
import {
  briefingStatus,
  coverageGaps,
  lastCoverage,
  type BriefingEmployee,
  type CoverageCandidate,
} from "./rules";
import { MANDATORY_CATEGORIES } from "./presets";
import type {
  BriefingCategory,
  BriefingDeliveryMode,
  BriefingParticipantStatus,
  BriefingStatus,
  JobRole,
  StaffBriefing,
} from "@/types/database";
import type { Locale } from "@/lib/i18n/messages";

type Db = Awaited<ReturnType<typeof createClient>>;

// Один литерал строкой (не конкатенация): postgrest-js выводит тип строки
// select() из ЛИТЕРАЛЬНОГО типа шаблонной строки — конкатенация через "+"
// стирает его до обычного `string`, и весь результат схлопывается в
// `GenericStringError`.
const BRIEFING_COLUMNS = `id, organization_id, category, title, content_summary, briefing_date, duration_minutes,
  instructor_name, instructor_role, job_roles, material_path, material_name, material_template_id, delivery_mode,
  comprehension_checked, comprehension_note, questions_logged, status, closed_at, annulled_at,
  annulled_by, annul_reason, created_by, created_at, updated_at, hire_employee_id`;

const BRIEFING_EMPLOYEE_COLUMNS =
  "id, job_role, is_active, birth_date, employed_since, internship_started_on, employed_until, archived_at";

/** Активные и архивные сотрудники организации в форме, которую понимает rules.ts. */
export async function getBriefingEmployees(supabase: Db, orgId: string): Promise<BriefingEmployee[]> {
  const result = await readAll<BriefingEmployee>((a, b) =>
    supabase
      .from("employees")
      .select(BRIEFING_EMPLOYEE_COLUMNS)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (result.error) {
    console.error("getBriefingEmployees: чтение сотрудников не удалось", result.error.message);
    return [];
  }
  return result.data;
}

export interface RoundListRow {
  id: string;
  employee_id: string;
  employee_name: string;
  /** Табельный номер: в Nachweis он различает двух однофамильцев. */
  employee_code: string | null;
  job_role: JobRole;
  status: BriefingParticipantStatus;
  signer_name: string | null;
  signature_path: string | null;
  confirm_locale: Locale | null;
  cycle_months: 6 | 12;
  absent_reason: string | null;
  void_reason: string | null;
  signed_at: string | null;
  created_at: string;
}

interface RawRoundRow {
  id: string;
  employee_id: string;
  job_role: JobRole;
  status: BriefingParticipantStatus;
  signer_name: string | null;
  signature_path: string | null;
  confirm_locale: Locale | null;
  cycle_months: 6 | 12;
  absent_reason: string | null;
  void_reason: string | null;
  signed_at: string | null;
  created_at: string;
  employees:
    | { full_name: string; employee_code: string | null }
    | { full_name: string; employee_code: string | null }[]
    | null;
}

/**
 * Ведомость одного инструктажа — с именем сотрудника, для экрана подписи и
 * карточки. `staff_briefing_participants` — растущая из года в год таблица
 * (append-only улика), поэтому `readAll`, а не голый `.select()`: без границы
 * PostgREST молча отдаёт первую тысячу и роспуск роспустят неполным.
 */
export async function getRoundList(supabase: Db, orgId: string, briefingId: string): Promise<RoundListRow[]> {
  const result = await readAll<RawRoundRow>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select(
        `id, employee_id, job_role, status, signer_name, signature_path, confirm_locale, cycle_months,
        absent_reason, void_reason, signed_at, created_at, employees(full_name, employee_code)`,
      )
      .eq("organization_id", orgId)
      .eq("briefing_id", briefingId)
      .order("created_at")
      .order("id")
      .range(a, b),
  );
  if (result.error) {
    console.error("getRoundList: чтение ведомости не удалось", result.error.message);
    return [];
  }
  return result.data.map((row) => {
    const employeeRaw = row.employees as unknown as
      | { full_name: string; employee_code: string | null }
      | { full_name: string; employee_code: string | null }[]
      | null;
    const employee = Array.isArray(employeeRaw) ? employeeRaw[0] : employeeRaw;
    return {
      id: row.id as string,
      employee_id: row.employee_id as string,
      employee_name: employee?.full_name ?? "",
      employee_code: employee?.employee_code ?? null,
      job_role: row.job_role as JobRole,
      status: row.status as BriefingParticipantStatus,
      signer_name: row.signer_name as string | null,
      signature_path: row.signature_path as string | null,
      confirm_locale: row.confirm_locale as Locale | null,
      cycle_months: row.cycle_months as 6 | 12,
      absent_reason: row.absent_reason as string | null,
      void_reason: row.void_reason as string | null,
      signed_at: row.signed_at as string | null,
      created_at: row.created_at as string,
    };
  });
}

/** Одна запись инструктажа. `null` — не найдена в этой организации. */
export async function getBriefing(supabase: Db, orgId: string, id: string): Promise<StaffBriefing | null> {
  const { data, error } = await supabase
    .from("staff_briefings")
    .select(BRIEFING_COLUMNS)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {
    console.error("getBriefing: чтение записи не удалось", error.message);
    return null;
  }
  return (data as unknown as StaffBriefing) ?? null;
}

export interface BriefingListRow {
  id: string;
  category: BriefingCategory;
  title: string;
  briefing_date: string;
  job_roles: JobRole[];
  status: BriefingStatus;
  delivery_mode: BriefingDeliveryMode | null;
  closed_at: string | null;
  annulled_at: string | null;
  /** Приёмная ведомость — на одного человека; в списке они идут отдельной группой. */
  hire_employee_id: string | null;
  counts: { pending: number; signed: number; paper: number; absent: number; voided: number };
}

function emptyCounts(): BriefingListRow["counts"] {
  return { pending: 0, signed: 0, paper: 0, absent: 0, voided: 0 };
}

/**
 * Список инструктажей организации, новые сверху, со сводкой по ведомости
 * (сколько подписано/осталось). Обе таблицы — растущие из года в год, поэтому
 * читаются целиком через `readAll`, не одним `.select()`.
 */
export async function listBriefings(supabase: Db, orgId: string): Promise<BriefingListRow[]> {
  const [briefings, participants] = await Promise.all([
    readAll<Omit<BriefingListRow, "counts">>((a, b) =>
      supabase
        .from("staff_briefings")
        .select(
          "id, category, title, briefing_date, job_roles, status, delivery_mode, closed_at, annulled_at, hire_employee_id",
        )
        .eq("organization_id", orgId)
        .order("briefing_date", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    readAll<{ briefing_id: string; status: BriefingParticipantStatus }>((a, b) =>
      supabase
        .from("staff_briefing_participants")
        .select("briefing_id, status")
        .eq("organization_id", orgId)
        .order("id")
        .range(a, b),
    ),
  ]);
  if (briefings.error) {
    console.error("listBriefings: чтение списка не удалось", briefings.error.message);
    return [];
  }
  if (participants.error) {
    console.error("listBriefings: чтение ведомостей не удалось", participants.error.message);
  }

  const counts = new Map<string, BriefingListRow["counts"]>();
  for (const row of participants.data) {
    const c = counts.get(row.briefing_id) ?? emptyCounts();
    c[row.status] += 1;
    counts.set(row.briefing_id, c);
  }

  return briefings.data.map((b) => ({ ...b, counts: counts.get(b.id) ?? emptyCounts() }));
}

/** Сырая строка join'а `staff_briefing_participants` × родитель `staff_briefings`. */
interface RawCoverageRow {
  employee_id: string;
  status: BriefingParticipantStatus;
  cycle_months: 6 | 12;
  staff_briefings:
    | { category: BriefingCategory; briefing_date: string; status: BriefingStatus }
    | { category: BriefingCategory; briefing_date: string; status: BriefingStatus }[]
    | null;
}

/**
 * Строка сырого join'а → `CoverageCandidate` для rules.ts. Обе статусные
 * колонки проходят НЕТРОНУТЫМИ — экспортируется отдельно от `getCoverage`,
 * чтобы именно этот контракт проверялся юнит-тестом без обращения к базе (это
 * ровно то место, где carried finding задачи 2 → 3 можно тихо внести обратно).
 */
export function toCoverageCandidate(row: RawCoverageRow): CoverageCandidate {
  const parent = Array.isArray(row.staff_briefings) ? row.staff_briefings[0] : row.staff_briefings;
  return {
    employee_id: row.employee_id,
    category: parent!.category,
    briefing_date: parent!.briefing_date,
    cycle_months: row.cycle_months,
    participant_status: row.status,
    briefing_status: parent!.status,
  };
}

/** Состояние одной обязательной темы у одного человека — для карточки сотрудника. */
export interface EmployeeBriefingRow {
  category: BriefingCategory;
  /** Дата последней ЗАСЧИТАННОЙ подписи (подпись в закрытой ведомости) или null. */
  lastDate: string | null;
  /**
   * Состояние темы ТЕМ ЖЕ правилом, что блок долгов и напоминания
   * (`briefingStatus`). Считать здесь «подписано хоть когда-нибудь» значило бы
   * показывать зелёную галочку там, где соседний экран пишет «просрочен»: у
   * годового инструктажа двухлетней давности подпись есть, а силы у неё нет.
   */
  state: "ok" | "due_soon" | "overdue" | "never";
  /**
   * Незакрытая приёмная ведомость по этой теме, если она есть. По ней поток
   * продолжают, а не заводят вторую: иначе прерванный приём (человек ушёл на
   * смену на третьей теме) оставлял бы в доказательной папке дубли, которые
   * убираются только аннулированием.
   */
  openBriefingId: string | null;
  openParticipantId: string | null;
  openParticipantStatus: BriefingParticipantStatus | null;
}

interface RawEmployeeBriefingRow {
  id: string;
  status: BriefingParticipantStatus;
  /** Цикл зафиксирован в строке ведомости на момент инструктажа (6 у несовершеннолетних). */
  cycle_months: 6 | 12;
  staff_briefings:
    | { id: string; category: BriefingCategory; briefing_date: string; status: BriefingStatus; hire_employee_id: string | null }
    | { id: string; category: BriefingCategory; briefing_date: string; status: BriefingStatus; hire_employee_id: string | null }[]
    | null;
}

/**
 * Четыре обязательные темы глазами одного человека: что подписано и когда, и не
 * остался ли незаконченный приёмный инструктаж. Порядок строк — как в
 * справочнике (`MANDATORY_CATEGORIES`), чтобы номера тем на карточке совпадали
 * с номерами в форме создания.
 *
 * Читает ВСЕ ведомости этого человека, а не только приёмные: подпись, собранная
 * общей ведомостью фирмы, засчитывается точно так же — иначе карточка требовала
 * бы провести заново то, что человек уже подписал вместе со всеми.
 */
export async function getEmployeeBriefings(
  supabase: Db,
  orgId: string,
  employeeId: string,
  today: string,
): Promise<EmployeeBriefingRow[]> {
  const result = await readAll<RawEmployeeBriefingRow>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select(
        "id, status, cycle_months, staff_briefings!inner(id, category, briefing_date, status, hire_employee_id)",
      )
      .eq("organization_id", orgId)
      .eq("employee_id", employeeId)
      .order("id")
      .range(a, b),
  );
  if (result.error) {
    console.error("getEmployeeBriefings: чтение не удалось", result.error.message);
  }

  // Кандидаты отдаём в rules.ts НЕОТФИЛЬТРОВАННЫМИ — что считается охватом,
  // решает там `isCountedCoverage`, и дублировать это правило здесь нельзя:
  // разойдясь, карточка и блок долгов начнут спорить о судьбе одного человека.
  const candidates: CoverageCandidate[] = [];
  const open = new Map<BriefingCategory, { briefingId: string; participantId: string; status: BriefingParticipantStatus }>();

  for (const row of result.data) {
    const parentRaw = row.staff_briefings;
    const parent = Array.isArray(parentRaw) ? parentRaw[0] : parentRaw;
    if (!parent) continue;

    candidates.push({
      employee_id: employeeId,
      category: parent.category,
      briefing_date: parent.briefing_date,
      cycle_months: row.cycle_months,
      participant_status: row.status,
      briefing_status: parent.status,
    });

    // Незаконченным считаем только приёмную ведомость этого человека: чужой
    // общий черновик фирмы — не его незаконченное дело, и вести человека в него
    // с карточки было бы вмешательством в чужую ведомость.
    if (parent.status === "draft" && parent.hire_employee_id === employeeId) {
      open.set(parent.category, { briefingId: parent.id, participantId: row.id, status: row.status });
    }
  }

  return MANDATORY_CATEGORIES.map((category) => {
    const openRow = open.get(category) ?? null;
    const last = lastCoverage(candidates, category);
    return {
      category,
      lastDate: last?.briefing_date ?? null,
      state: briefingStatus(last, today),
      openBriefingId: openRow?.briefingId ?? null,
      openParticipantId: openRow?.participantId ?? null,
      openParticipantStatus: openRow?.status ?? null,
    };
  });
}

/**
 * Название и содержание последней ЗАКРЫТОЙ ведомости фирмы по каждой
 * обязательной теме. Ими заполняется приёмный инструктаж: у фирмы этот текст
 * уже выправлен под свои материалы и уже стоял в документе, который подписывали,
 * — брать вместо него черновик по нормам значило бы, что у новичка в Nachweis
 * окажется не то, по чему учат всех остальных.
 */
export async function getLastClosedTexts(
  supabase: Db,
  orgId: string,
): Promise<Map<BriefingCategory, { title: string; content_summary: string }>> {
  const result = await readAll<{
    category: BriefingCategory;
    title: string;
    content_summary: string;
    briefing_date: string;
  }>((a, b) =>
    supabase
      .from("staff_briefings")
      .select("category, title, content_summary, briefing_date")
      .eq("organization_id", orgId)
      .eq("status", "closed")
      .in("category", MANDATORY_CATEGORIES)
      .order("briefing_date", { ascending: false })
      .order("id")
      .range(a, b),
  );
  if (result.error) {
    console.error("getLastClosedTexts: чтение не удалось", result.error.message);
  }

  const out = new Map<BriefingCategory, { title: string; content_summary: string }>();
  for (const row of result.data) {
    // Порядок — по дате убыванию, поэтому первая встреченная тема и есть
    // последняя закрытая.
    if (!out.has(row.category)) {
      out.set(row.category, { title: row.title, content_summary: row.content_summary });
    }
  }
  return out;
}

export interface CoverageOverview {
  today: string;
  /**
   * Штат в форме rules.ts — отдаётся наружу, чтобы карта покрытия
   * (`coverageMap`) считалась из ТЕХ ЖЕ строк, что и блок долгов, и без
   * второго запроса к сотрудникам на том же экране.
   */
  employees: BriefingEmployee[];
  /** Сырые строки охвата — для карточки сотрудника/PDF, которым нужна дата последней подписи. */
  rows: CoverageCandidate[];
  gaps: ReturnType<typeof coverageGaps>;
}

/**
 * Полный охват организации на дату `today` (её считает вызывающий гард через
 * `todayIn(session.organization.timezone)` — этот файл о часовых поясах не
 * знает). Join строится здесь, фильтр «что считается охватом» — в rules.ts.
 */
export async function getCoverage(supabase: Db, orgId: string, today: string): Promise<CoverageOverview> {
  const [employees, rawRows, briefings] = await Promise.all([
    getBriefingEmployees(supabase, orgId),
    readAll<RawCoverageRow>((a, b) =>
      supabase
        .from("staff_briefing_participants")
        .select("employee_id, status, cycle_months, staff_briefings!inner(category, briefing_date, status)")
        .eq("organization_id", orgId)
        .order("id")
        .range(a, b),
    ),
    readAll<{
      category: BriefingCategory;
      job_roles: JobRole[];
      status: BriefingStatus;
      hire_employee_id: string | null;
    }>((a, b) =>
      supabase
        .from("staff_briefings")
        // `hire_employee_id` нужен именно здесь: без него приёмная ведомость
        // считается ролевой и портит обе цифры охвата (см. coverageGaps).
        .select("category, job_roles, status, hire_employee_id")
        .eq("organization_id", orgId)
        .order("id")
        .range(a, b),
    ),
  ]);
  if (rawRows.error) console.error("getCoverage: чтение подписей не удалось", rawRows.error.message);
  if (briefings.error) console.error("getCoverage: чтение инструктажей не удалось", briefings.error.message);

  const rows = rawRows.data.map(toCoverageCandidate);
  const gaps = coverageGaps(employees, rows, briefings.data, today);
  return { today, employees, rows, gaps };
}
