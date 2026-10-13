// src/lib/actions/briefings.ts — годовой инструктаж (Jahresunterweisung):
// создание с ведомостью, подпись (цифровая и бумажная), закрытие,
// аннулирование, чтения для экранов. Стражи БД (миграция 153) дают вторую
// линию защиты — приложение объясняет отказ словами ДО отправки, база ловит
// гонку теми же кодами (см. src/lib/actions/explain-error.ts).
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { parsePaperScanDataUrl } from "@/lib/briefings/paper-scan";
import { checkPaperSignature } from "@/lib/briefings/paper-signature-server";
import {
  canClose,
  cycleMonths,
  eligibleFor,
  isStaleDraft,
  lastCoverageFor,
  participantsFor,
  type BriefingEmployee,
} from "@/lib/briefings/rules";
import { isHiringTopic, repeatsAnnually } from "@/lib/briefings/presets";
import * as query from "@/lib/briefings/query";
import { copyTemplateToOrg, findTemplate } from "@/lib/briefings/template-copy-server";
import { variantForJobRole } from "@/lib/briefings/template-library";
import {
  briefingSheetFolder,
  removeSignatureIfUnreferenced,
  signatureReferenced,
  verifySheetScan,
} from "@/lib/briefings/sheet-scan-server";
import { isSheetScanPath, paperSourcePath } from "@/lib/briefings/paper-scan";
import { heldAtIso, heldAtProblem } from "@/lib/briefings/held-at";
import { recordSeal } from "@/lib/briefings/seal-server";
import { removeUploadedObject } from "@/lib/storage/uploaded-object-server";
import {
  BRIEFING_DELIVERY_MODES,
  BRIEFING_TEMPLATE_VARIANTS,
  JOB_ROLES,
  type BriefingCategory,
  type BriefingDeliveryMode,
  type BriefingParticipantMode,
  type BriefingParticipantStatus,
  type BriefingTemplateVariant,
  type JobRole,
} from "@/types/database";

// Реальный маршрут раздела — "compliance-management", не "compliance" (это
// ключ модуля прав, не сегмент URL). Спутать легко: без правки здесь каждый
// write молча ревалидировал несуществующий путь, а экран отдавал устаревший кэш.
const BRIEFINGS_LIST_PATH = "/compliance-management/briefings";

async function requireBriefingAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "compliance")) throw refuseEdit(session);
  return session;
}

async function requireBriefingRead() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "compliance")) throw new ActionError("Forbidden");
  return session;
}

function pathFor(briefingId: string) {
  return `${BRIEFINGS_LIST_PATH}/${briefingId}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Потолок коротких текстовых полей — как в остальных действиях (`accidents.ts`,
 * `fines.ts`). Название и имя материала печатаются в Nachweis и в списке:
 * километровая строка из подделанного клиента ломала бы вёрстку документа, и
 * хранить её незачем.
 */
const MAX_TEXT = 200;
/** Потолок длинных полей ведомости (содержание, пометка о понимании) — BS6. */
const MAX_NOTE = 4000;
/** Потолок причин (отсутствие, отмена подписи, аннулирование) — BS6. */
const MAX_REASON = 500;

/**
 * Текст длиннее потолка — отказ, а НЕ молчаливая обрезка: поле печатается в
 * доказательном документе, и тихо укороченная фраза — это изменённое
 * доказательство (требование владельца 28.09, спек § 16).
 */
function assertLength(value: string | null | undefined, max: number) {
  if (typeof value === "string" && value.trim().length > max) throw new ActionError("briefingTextTooLong");
}

/** Итог создания: либо ведомость, либо отказ с ИМЕНАМИ тех, из-за кого (DT6). */
export type CreateBriefingResult =
  | { ok: true; id: string; participants: number }
  | { ok: false; code: string; names: string[] };

/**
 * Подходит ли редакция образца к теме ведомости.
 *
 * Тема — всегда: бланк защиты данных под общим годовым инструктажем (и
 * наоборот) сделал бы Nachweis недостоверным. Вариант — когда форма сказала,
 * какой выбирал человек: у годовой темы одна категория и три разных бланка, и
 * иначе переключение «доставка → офис» с невыключённым выбором не ловится
 * ничем. Безвариантный бланк (`variant === ""`) годится любой теме, у которой
 * он единственный.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Потолок поимённой ведомости (спек § 6.4): больше — это уже ведомость по должностям. */
const MAX_PEOPLE = 500;

/**
 * Какой бланк Gesamtunterweisung проводят (200): вариант выбранной редакции
 * образца, иначе — тот, что человек выбрал на экране, иначе — общий вариант
 * должностей состава, если он у всех один. Смешанный состав без образца —
 * `''` («неизвестно»): код охвата тогда судит по должности каждого участника.
 * У тем без вариантов — вариант образца (тема 8 — `driver`) или `''`.
 */
function briefingVariant(
  category: BriefingCategory,
  templateVariant: BriefingTemplateVariant | null,
  chosen: BriefingTemplateVariant | null | undefined,
  roles: JobRole[],
): BriefingTemplateVariant {
  if (templateVariant) return templateVariant;
  if (category !== "gesamtunterweisung") return "";
  if (chosen) return chosen;
  const byRole = new Set(roles.map((r) => variantForJobRole(r)));
  if (byRole.size === 1) return [...byRole][0];
  return "";
}

/**
 * У кого из этих людей тема уже стоит в НЕЗАКРЫТОЙ ведомости (строка `pending`
 * в черновике той же категории). Вторая ведомость на ту же тему тому же
 * человеку — дубль в доказательной папке, который убирается только
 * аннулированием (находка F6). Идентификаторы — чанками по 200: `in (…)` на
 * пятьсот uuid даёт URL, на который Kong отвечает 414.
 */
async function openDraftHolders(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  category: BriefingCategory,
  employeeIds: string[],
  today: string,
): Promise<string[]> {
  const holders = new Set<string>();
  type Parent = { briefing_date: string };
  for (let i = 0; i < employeeIds.length; i += 200) {
    const chunk = employeeIds.slice(i, i + 200);
    const res = await readAll<{ employee_id: string; staff_briefings: Parent | Parent[] | null }>((a, b) =>
      supabase
        .from("staff_briefing_participants")
        .select("employee_id, staff_briefings!inner(category, status, briefing_date)")
        .eq("organization_id", orgId)
        .eq("status", "pending")
        .eq("staff_briefings.status", "draft")
        .eq("staff_briefings.category", category)
        .in("employee_id", chunk)
        .order("id")
        .range(a, b),
    );
    if (res.error) throw new ActionError(explainDbError(res.error));
    for (const row of res.data) {
      const parent = Array.isArray(row.staff_briefings) ? row.staff_briefings[0] : row.staff_briefings;
      // Забытый черновик (старше двух месяцев, DT1) людей не держит: его
      // аннулируют, а не продолжают, и блокировать из-за него новый
      // инструктаж — значит оставить человека без инструктажа совсем.
      if (parent && isStaleDraft(parent.briefing_date, today)) continue;
      holders.add(row.employee_id);
    }
  }
  return [...holders];
}

/**
 * У кого из этих людей РАЗОВАЯ тема уже подписана в закрытой ведомости (DT4).
 * Разовую тему (защита данных, AGG, документы) повторять незачем: вторая
 * подпись — дубль в доказательной папке. Годовые сюда не идут — повтор у них
 * законен и просто сдвигает срок. Бланк — по должности (`lastCoverageFor`).
 */
async function alreadySignedOnce(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  category: BriefingCategory,
  people: BriefingEmployee[],
): Promise<string[]> {
  if (repeatsAnnually(category) || people.length === 0) return [];
  const out: string[] = [];
  for (let i = 0; i < people.length; i += 200) {
    const chunk = people.slice(i, i + 200);
    const res = await readAll<Parameters<typeof query.toCoverageCandidate>[0]>((a, b) =>
      supabase
        .from("staff_briefing_participants")
        .select(query.COVERAGE_SELECT)
        .eq("organization_id", orgId)
        .eq("staff_briefings.category", category)
        .in(
          "employee_id",
          chunk.map((e) => e.id),
        )
        .order("id")
        .range(a, b),
    );
    if (res.error) throw new ActionError(explainDbError(res.error));
    const rows = res.data.map(query.toCoverageCandidate);
    for (const e of chunk) {
      if (lastCoverageFor(rows.filter((r) => r.employee_id === e.id), category, e.job_role)) out.push(e.id);
    }
  }
  return out;
}

/** Имена людей по id — для отказа, который называет, из-за кого (DT6). */
async function namesOf(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  ids: string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const res = await readAll<{ id: string; full_name: string }>((a, b) =>
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .in("id", ids.slice(0, 200))
      .order("full_name")
      .order("id")
      .range(a, b),
  );
  return res.error ? [] : res.data.map((r) => r.full_name);
}

function templateFitsTopic(
  template: { category: BriefingCategory; variant: BriefingTemplateVariant },
  category: BriefingCategory,
  variant?: BriefingTemplateVariant | null,
): boolean {
  if (template.category !== category) return false;
  if (template.variant === "") return true;
  return variant == null || template.variant === variant;
}

// ---------------------------------------------------------------------------
// Создание
// ---------------------------------------------------------------------------

export interface CreateBriefingInput {
  category: BriefingCategory;
  title: string;
  content_summary?: string;
  briefing_date: string;
  /**
   * Необязательна (156): поля в форме нет, остаётся дата. Если значение всё же
   * приходит (старый вызов, API), проверяем диапазон — 0 или 10 000 минут в
   * документе для надзора бессмысленны.
   */
  duration_minutes?: number | null;
  instructor_name: string;
  instructor_role?: string;
  job_roles: JobRole[];
  material_path?: string | null;
  material_name?: string | null;
  /**
   * Редакция образца KEPwise (166). Приходит от формы выбором «Взять из
   * библиотеки» и проверяется по реестру: id пишется в ведомость, а Nachweis по
   * нему печатает «по какому образцу учили». Самой копии в хранилище фирмы
   * форма НЕ делает — её делает это действие, см. ниже.
   */
  material_template_id?: string | null;
  /**
   * Вариант темы, который человек видел на экране, когда выбирал образец.
   * Нужен только для сверки: у годовой темы три разных бланка (доставка,
   * мастерская, офис) с ОДНОЙ категорией, и смена варианта без сброса выбора
   * иначе не ловится ничем.
   */
  material_variant?: BriefingTemplateVariant | null;
  // Формат и подтверждение понимания — нужны уже на входе, потому что без них
  // `canClose` не пропустит закрытие, а отдельного действия «сохранить формат
  // черновика» этот срез не заводит: правится вместе с созданием.
  delivery_mode?: BriefingDeliveryMode | null;
  comprehension_checked?: boolean;
  comprehension_note?: string;
  questions_logged?: boolean;
  /**
   * Как собран состав (200). `roles` (по умолчанию) — по должностям на дату,
   * как было всегда; `people` — поимённо, `employee_ids` обязателен, а
   * `job_roles` сервер считает сам из должностей выбранных.
   */
  participant_mode?: BriefingParticipantMode;
  employee_ids?: string[];
}

/**
 * Черновик + ведомость одним заходом. Состав ведомости решает `participantsFor`
 * по активным на `briefing_date` сотрудникам — не по «сейчас работает», а по
 * тому, кто работал НА ДАТУ инструктажа. Пустая ведомость не блокируется здесь:
 * закрыть такой черновик не даст `canClose` (`briefingNoParticipants`), а
 * состав можно досчитать позже через `recomposeParticipants`.
 *
 * `job_roles`/`delivery_mode`/`briefing_date` проверяются здесь ДО записи: в
 * базе ограничена только `category` (check-констрейнт), а произвольная строка
 * роли или формата дошла бы до печати в Nachweis, который читает инспектор.
 */
export async function createBriefing(input: CreateBriefingInput): Promise<CreateBriefingResult> {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;
  const today = todayIn(session.organization.timezone);

  const mode: BriefingParticipantMode = input.participant_mode ?? "roles";
  if (mode !== "roles" && mode !== "people") throw new ActionError("errValueUnsupported");

  // Поимённый режим: список людей — враждебное значение из браузера. Проверяем
  // форму до любого чтения, а принадлежность организации и «можно выбрать на
  // эту дату» — по базе ниже.
  const peopleIds = mode === "people" ? [...new Set(input.employee_ids ?? [])] : [];
  if (mode === "people") {
    if (peopleIds.length === 0) throw new ActionError("briefingPickNobodySelected");
    if (peopleIds.length > MAX_PEOPLE) throw new ActionError("errValueUnsupported");
    if (peopleIds.some((id) => typeof id !== "string" || !UUID_RE.test(id))) {
      throw new ActionError("errValueUnsupported");
    }
  }

  const jobRolesIn = mode === "roles" ? (input.job_roles ?? []) : [];
  if (mode === "roles" && jobRolesIn.length === 0) throw new ActionError("errFieldMissing");
  if (jobRolesIn.some((r) => !JOB_ROLES.includes(r))) throw new ActionError("errValueUnsupported");
  if (input.material_variant != null && !BRIEFING_TEMPLATE_VARIANTS.includes(input.material_variant)) {
    throw new ActionError("errValueUnsupported");
  }
  if (!input.title?.trim()) throw new ActionError("errFieldMissing");
  assertLength(input.title, MAX_TEXT);
  assertLength(input.content_summary, MAX_NOTE);
  assertLength(input.instructor_name, MAX_TEXT);
  assertLength(input.instructor_role, MAX_TEXT);
  assertLength(input.material_name, MAX_TEXT);
  assertLength(input.comprehension_note, MAX_NOTE);
  // Путь материала приходит из браузера (файл грузится напрямую в Storage,
  // мимо лимита тела server action) — значит это ВРАЖДЕБНОЕ значение. Без
  // проверки префикса можно записать в свою ведомость ссылку на чужой файл:
  // ровно так однажды чистка выписок удалила файл другой организации.
  //
  // Одного префикса мало: `<org>/briefings/../employee-docs/<emp>/x.pdf`
  // проверку на startsWith проходит, а ведёт в документы сотрудника. И тип
  // файла нельзя оставлять на совести клиента — политика бакета разрешает
  // внутри своей организации любой MIME, то есть подделанный клиент записал бы
  // в Nachweis ссылку на .exe.
  if (input.material_path) {
    const path = input.material_path;
    const allowedExt = /\.(pdf|pptx?|docx?)$/i;
    if (
      !path.startsWith(`${orgId}/briefings/`) ||
      path.includes("..") ||
      !allowedExt.test(path)
    ) {
      throw new ActionError("Forbidden");
    }
  }
  if (!input.instructor_name?.trim()) throw new ActionError("errFieldMissing");
  if (!DATE_RE.test(input.briefing_date)) throw new ActionError("errDateInvalid");
  // Дата ведомости — день, когда инструктаж ПРОШЁЛ (или идёт): будущая дата в
  // доказательном документе — неправда, а «провести потом» — это не ведомость
  // (DT7). Сравниваем с «сегодня» организации, не UTC.
  if (input.briefing_date > today) throw new ActionError("briefingDateFuture");
  if (
    input.duration_minutes != null &&
    (!Number.isInteger(input.duration_minutes) || input.duration_minutes < 1 || input.duration_minutes > 600)
  ) {
    throw new ActionError("errValueUnsupported");
  }
  if (input.delivery_mode != null && !BRIEFING_DELIVERY_MODES.includes(input.delivery_mode)) {
    throw new ActionError("errValueUnsupported");
  }
  // Ссылка на редакцию образца тоже приходит из браузера. Сверяем с реестром:
  // чужой или выдуманный id в ведомости означал бы Nachweis, который ссылается
  // на образец, по которому не учили.
  //
  // Копия образца делается ЗДЕСЬ, на отправке, а не в момент выбора: до 20.09
  // кнопка «Взять» копировала файл сразу, и каждое раздумье («не та тема»,
  // «закрою форму») оставляло в бакете фирмы объект, на который никто не
  // ссылается. Приёмный поток так работал с самого начала — теперь оба пути
  // одинаковы.
  let materialPath = input.material_path ?? null;
  let materialName = input.material_name?.trim() || null;
  let materialTemplateId: string | null = null;
  let template: Awaited<ReturnType<typeof findTemplate>> = null;
  if (input.material_template_id) {
    template = await findTemplate(supabase, input.material_template_id);
    if (!template) throw new ActionError("errTemplateMissing");
    // Тема образца обязана совпадать с темой ведомости. Id редакции живёт в
    // браузере и переживает смену темы в форме, если её забыли сбросить: без
    // этой сверки под «Защитой данных» оказывался водительский бланк, а
    // Nachweis печатал бы, что учили именно по нему.
    if (!templateFitsTopic(template, input.category, input.material_variant)) {
      throw new ActionError("errTemplateMismatch");
    }
    materialTemplateId = template.id;
  }

  const employees = await query.getBriefingEmployees(supabase, orgId);

  // Состав. По должностям — прежнее правило `participantsFor` (кто работает на
  // дату). Поимённо — ровно выбранные: все из этой организации, никто не
  // уволен и не в архиве на дату (`eligibleFor`; будущий старт допустим —
  // § 12 ArbSchG велит инструктировать ДО начала работы), и ни у кого эта тема
  // не стоит в незакрытой ведомости.
  let included: { employee_id: string; job_role: JobRole; cycle_months: 6 | 12 }[];
  let jobRoles: JobRole[];
  if (mode === "people") {
    const byId = new Map(employees.map((e) => [e.id, e]));
    const chosen = peopleIds.map((id) => byId.get(id));
    if (chosen.some((e) => !e)) throw new ActionError("errNoRightsHere");
    const people = chosen as NonNullable<(typeof chosen)[number]>[];
    // Отказы называют людей (DT6): «кто-то из выбранных» заставлял бы
    // перебирать сорок галочек, чтобы найти одну.
    const gone = people.filter((e) => !eligibleFor(e, input.briefing_date)).map((e) => e.id);
    if (gone.length > 0) {
      return { ok: false, code: "briefingPickNotEligibleNames", names: await namesOf(supabase, orgId, gone) };
    }
    const holders = await openDraftHolders(supabase, orgId, input.category, peopleIds, today);
    if (holders.length > 0) {
      return { ok: false, code: "briefingAlreadyOpenNames", names: await namesOf(supabase, orgId, holders) };
    }
    const signed = await alreadySignedOnce(supabase, orgId, input.category, people);
    if (signed.length > 0) {
      return { ok: false, code: "briefingAlreadySignedNames", names: await namesOf(supabase, orgId, signed) };
    }
    included = people.map((e) => ({
      employee_id: e.id,
      job_role: e.job_role,
      cycle_months: cycleMonths(e, input.briefing_date),
    }));
    // Колонка обязательна (153) — пишем набор должностей выбранных, в
    // устойчивом порядке. Охват должностей по такой ведомости не считается
    // (`coversRoles`), а Nachweis печатает для неё поимённую фразу.
    jobRoles = [...new Set(people.map((e) => e.job_role))].sort();
  } else {
    jobRoles = jobRolesIn;
    included = participantsFor(employees, jobRoles, input.briefing_date).included;
  }
  const variant = briefingVariant(
    input.category,
    template?.variant ?? null,
    input.material_variant,
    jobRoles,
  );

  // Копия образца — после всех проверок состава: отказ «уже в незакрытой
  // ведомости» не должен оставлять в бакете фирмы файл, на который никто не
  // ссылается. Свой файл сильнее образца: если форма прислала и путь, и id
  // редакции, копию не делаем — иначе она тут же осталась бы сиротой.
  // Копия, сделанная ЭТИМ вызовом: если запись ниже откажет, её надо убрать —
  // иначе в бакете фирмы остаётся файл, на который никто не ссылается (BS9).
  let copiedPath: string | null = null;
  if (template && !materialPath) {
    const copy = await copyTemplateToOrg(orgId, template);
    materialPath = copy.path;
    materialName = copy.name;
    copiedPath = copy.path;
  }

  const { data: briefing, error: briefingError } = await supabase
    .from("staff_briefings")
    .insert({
      organization_id: orgId,
      category: input.category,
      title: input.title.trim().slice(0, MAX_TEXT),
      content_summary: input.content_summary?.trim() ?? "",
      briefing_date: input.briefing_date,
      duration_minutes: input.duration_minutes ?? null,
      instructor_name: input.instructor_name.trim(),
      instructor_role: input.instructor_role?.trim() ?? "",
      job_roles: jobRoles,
      participant_mode: mode,
      variant,
      material_path: materialPath,
      material_name: materialName?.slice(0, MAX_TEXT) ?? null,
      material_template_id: materialTemplateId,
      delivery_mode: input.delivery_mode ?? null,
      comprehension_checked: input.comprehension_checked ?? false,
      comprehension_note: input.comprehension_note?.trim() ?? "",
      questions_logged: input.questions_logged ?? false,
      status: "draft",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (briefingError || !briefing) {
    if (copiedPath) await removeUploadedObject(copiedPath, STORAGE_BUCKETS.documents);
    throw new ActionError(explainDbError(briefingError ?? {}));
  }

  // Один INSERT ОДНОРОДНЫХ объектов: все строки ведомости несут одни и те же
  // ключи (organization_id, briefing_id, employee_id, job_role, cycle_months,
  // status) — PostgREST в пакетной вставке подставляет NULL там, где ключа нет
  // в конкретном объекте, а не умолчание схемы.
  if (included.length > 0) {
    const rows = included.map((p) => ({
      organization_id: orgId,
      briefing_id: briefing.id as string,
      employee_id: p.employee_id,
      job_role: p.job_role,
      cycle_months: p.cycle_months,
      status: "pending" as const,
    }));
    const { error: participantsError } = await supabase.from("staff_briefing_participants").insert(rows);
    if (participantsError) {
      // Ведомость без состава, которую никто не просил, — убираем вместе с
      // копией образца: черновик без подписей удаляется штатно (153).
      await supabase.from("staff_briefings").delete().eq("id", briefing.id).eq("organization_id", orgId).select("id");
      if (copiedPath) await removeUploadedObject(copiedPath, STORAGE_BUCKETS.documents);
      throw new ActionError(explainDbError(participantsError));
    }
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: briefing.id as string,
    action: "created",
    payload: {
      category: input.category,
      job_roles: jobRoles,
      participant_mode: mode,
      variant,
      participants: included.length,
    },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
  return { ok: true, id: briefing.id as string, participants: included.length };
}

// ---------------------------------------------------------------------------
// Приём на работу
// ---------------------------------------------------------------------------

export interface HiringTopicInput {
  category: BriefingCategory;
  /** Название и содержание готовит экран: он знает язык и текст прошлой ведомости фирмы. */
  title: string;
  content_summary?: string;
  /**
   * Редакция образца из библиотеки на языке сотрудника (166). Копию в
   * хранилище фирмы делает СЕРВЕР при отправке: экран приёма только выбирает
   * язык и вариант, и копировать четыре файла до того, как человек нажал
   * «Провести», значило бы оставлять мусор в бакете после каждого раздумья.
   */
  material_template_id?: string | null;
  /** Готовый материал фирмы — если тему проводят по своему файлу, а не по образцу. */
  material_path?: string | null;
  material_name?: string | null;
  /** Вариант темы, который выбрал человек, — для той же сверки, что в `createBriefing`. */
  material_variant?: BriefingTemplateVariant | null;
}

export interface CreateHiringBriefingsInput {
  employeeId: string;
  topics: HiringTopicInput[];
  briefing_date: string;
  /** Необязательна (156) — в форме приёма поля нет, остаётся дата. */
  duration_minutes?: number | null;
  instructor_name: string;
  instructor_role?: string;
}

/**
 * Инструктаж при приёме: по одной ведомости на тему, в каждой — ОДИН человек.
 *
 * Состав пишется адресно, МИМО `participantsFor`. Это не срез общего правила, а
 * его противоположность по смыслу: § 12 ArbSchG требует инструктировать до
 * начала работы, а `worksOn` человека, принятого с первого числа следующего
 * месяца, на сегодня не считает работающим — обычный путь создал бы четыре
 * пустые ведомости, которые нельзя ни закрыть, ни удалить по одной.
 *
 * Действие идемпотентно: тему с засчитанной подписью пропускает, а тему с
 * незакрытой приёмной ведомостью возвращает как есть. Иначе повторное нажатие
 * (человек ушёл на смену на третьей теме, кадровик вернулся к карточке) плодило
 * бы дубли в доказательной папке, а убрать их можно только аннулированием.
 *
 * `delivery_mode: "praesenz"` ставится сразу: приём — это очная беседа, и она
 * честно описывает то, как всё происходит. Без формата `canClose` не пропустит
 * закрытие, а отдельного шага «выбрать формат» у этого потока нет.
 */
export async function createHiringBriefings(input: CreateHiringBriefingsInput) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  if (!input.topics?.length) throw new ActionError("errFieldMissing");
  // Поток — только про обязательные темы. Своя тема заводится обычной формой,
  // где виден состав по должностям: провести её «на одного» можно, но это
  // осознанный выбор, а не побочный эффект приёма.
  // Тема 8 (ежегодный инструктаж водителя) в приём не входит: первый раз её
  // проводят в течение года (ответ владельца 28.09, п. 3) — обычной ведомостью.
  if (input.topics.some((topic) => !isHiringTopic(topic.category))) {
    throw new ActionError("errValueUnsupported");
  }
  if (
    input.topics.some(
      (topic) => topic.material_variant != null && !BRIEFING_TEMPLATE_VARIANTS.includes(topic.material_variant),
    )
  ) {
    throw new ActionError("errValueUnsupported");
  }
  if (input.topics.some((topic) => !topic.title?.trim())) throw new ActionError("errFieldMissing");
  for (const topic of input.topics) {
    assertLength(topic.title, MAX_TEXT);
    assertLength(topic.content_summary, MAX_NOTE);
    assertLength(topic.material_name, MAX_TEXT);
  }
  assertLength(input.instructor_name, MAX_TEXT);
  assertLength(input.instructor_role, MAX_TEXT);
  // Свой файл в приёмном потоке проверяется ровно как в createBriefing: путь
  // приходит из браузера, и без префикса организации в ведомость можно вписать
  // ссылку на чужой документ.
  for (const topic of input.topics) {
    if (!topic.material_path) continue;
    if (
      !topic.material_path.startsWith(`${orgId}/briefings/`) ||
      topic.material_path.includes("..") ||
      !/\.(pdf|pptx?|docx?)$/i.test(topic.material_path)
    ) {
      throw new ActionError("Forbidden");
    }
  }
  if (!input.instructor_name?.trim()) throw new ActionError("errFieldMissing");
  if (!DATE_RE.test(input.briefing_date)) throw new ActionError("errDateInvalid");
  // Приём проводят до начала работы, но не «завтра задним числом»: дата
  // ведомости — день беседы, и будущей она быть не может (DT7).
  if (input.briefing_date > todayIn(session.organization.timezone)) throw new ActionError("briefingDateFuture");
  if (
    input.duration_minutes != null &&
    (!Number.isInteger(input.duration_minutes) || input.duration_minutes < 1 || input.duration_minutes > 600)
  ) {
    throw new ActionError("errValueUnsupported");
  }

  // Сотрудник — из СВОЕЙ организации: страж базы это тоже проверит, но отказ
  // базы человек прочитает как «нет прав здесь», а не как «это не ваш сотрудник».
  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select("id, job_role, birth_date, archived_at")
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (employeeError) throw new ActionError(explainDbError(employeeError));
  if (!employee) throw new ActionError("errNoRightsHere");
  // Своя причина, а не «значение не поддерживается» (BS9): человек из архива
  // приёма не проходит, и экран должен сказать это словами.
  if (employee.archived_at) throw new ActionError("briefingEmployeeArchived");

  // Состояние считаем на СЕГОДНЯ, а не на дату ведомости: вопрос «нужно ли
  // проводить» решается сейчас, и человек с просроченной годовой темой не
  // должен получить приёмную ведомость — её проводят обычной, на должность.
  const state = await query.getEmployeeBriefings(
    supabase,
    orgId,
    input.employeeId,
    todayIn(session.organization.timezone),
  );
  const byCategory = new Map(state.map((row) => [row.category, row]));
  const months = cycleMonths(
    { id: input.employeeId, job_role: employee.job_role as JobRole, is_active: true,
      birth_date: employee.birth_date as string | null, employed_since: null,
      internship_started_on: null, employed_until: null, archived_at: null },
    input.briefing_date,
  );

  const created: { category: BriefingCategory; briefingId: string; participantId: string }[] = [];
  const resumed: { category: BriefingCategory; briefingId: string; participantId: string }[] = [];
  const skipped: BriefingCategory[] = [];

  for (const topic of input.topics) {
    const known = byCategory.get(topic.category);
    if (known?.openBriefingId && known.openParticipantId) {
      resumed.push({
        category: topic.category,
        briefingId: known.openBriefingId,
        participantId: known.openParticipantId,
      });
      continue;
    }
    if (known?.lastDate) {
      skipped.push(topic.category);
      continue;
    }

    // Копия образца делается ЗДЕСЬ — только для темы, которая действительно
    // заводится. Пропущенная (уже подписана) или продолженная тема файла не
    // создаёт: иначе каждое повторное открытие карточки оставляло бы в бакете
    // фирмы четыре копии, на которые никто не ссылается.
    let materialPath = topic.material_path ?? null;
    let materialName = topic.material_name?.trim() || null;
    let materialTemplateId: string | null = null;
    let templateVariant: BriefingTemplateVariant | null = null;
    let copiedPath: string | null = null;
    if (topic.material_template_id) {
      const template = await findTemplate(supabase, topic.material_template_id);
      if (!template) throw new ActionError("errTemplateMissing");
      if (!templateFitsTopic(template, topic.category, topic.material_variant)) {
        throw new ActionError("errTemplateMismatch");
      }
      const copy = await copyTemplateToOrg(orgId, template);
      materialPath = copy.path;
      materialName = copy.name;
      materialTemplateId = copy.templateId;
      templateVariant = template.variant;
      copiedPath = copy.path;
    }

    const { data: briefing, error: briefingError } = await supabase
      .from("staff_briefings")
      .insert({
        organization_id: orgId,
        category: topic.category,
        title: topic.title.trim().slice(0, MAX_TEXT),
        content_summary: topic.content_summary?.trim() ?? "",
        briefing_date: input.briefing_date,
        duration_minutes: input.duration_minutes ?? null,
        instructor_name: input.instructor_name.trim(),
        instructor_role: input.instructor_role?.trim() ?? "",
        material_path: materialPath,
        material_name: materialName?.slice(0, MAX_TEXT) ?? null,
        material_template_id: materialTemplateId,
        // Должность обязательна схемой, но охват должностей по этой записи не
        // считается — её отличает `hire_employee_id` (миграция 155).
        job_roles: [employee.job_role as JobRole],
        hire_employee_id: input.employeeId,
        // Бланк Gesamtunterweisung (200): по редакции, по выбору на экране или
        // по должности новичка. Режим состава не пишем — у приёмной свой
        // признак, `hire_employee_id`.
        variant: briefingVariant(topic.category, templateVariant, topic.material_variant, [
          employee.job_role as JobRole,
        ]),
        delivery_mode: "praesenz" as const,
        status: "draft" as const,
        created_by: session.userId,
      })
      .select("id")
      .single();
    if (briefingError || !briefing) {
      // Копия образца без ведомости — сирота в бакете фирмы (BS9).
      if (copiedPath) await removeUploadedObject(copiedPath, STORAGE_BUCKETS.documents);
      throw new ActionError(explainDbError(briefingError ?? {}));
    }

    const { data: participant, error: participantError } = await supabase
      .from("staff_briefing_participants")
      .insert({
        organization_id: orgId,
        briefing_id: briefing.id as string,
        employee_id: input.employeeId,
        job_role: employee.job_role as JobRole,
        cycle_months: months,
        status: "pending" as const,
      })
      .select("id")
      .single();
    if (participantError || !participant) {
      await supabase.from("staff_briefings").delete().eq("id", briefing.id).eq("organization_id", orgId).select("id");
      if (copiedPath) await removeUploadedObject(copiedPath, STORAGE_BUCKETS.documents);
      throw new ActionError(explainDbError(participantError ?? {}));
    }

    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "staff_briefing",
      entityId: briefing.id as string,
      action: "created_on_hire",
      payload: { category: topic.category, employee_id: input.employeeId },
    });

    created.push({
      category: topic.category,
      briefingId: briefing.id as string,
      participantId: participant.id as string,
    });
  }

  revalidatePath(BRIEFINGS_LIST_PATH);
  revalidatePath(`/employees/${input.employeeId}`);
  return { created, resumed, skipped };
}

// ---------------------------------------------------------------------------
// Подпись
// ---------------------------------------------------------------------------

/**
 * Строка, которую собираются подписать, — и проверка ДО загрузки файла (BS3):
 * подписывать можно только `pending` в черновике. Иначе файл сначала ложился
 * в бакет подписей, запись отказывала, а убрать его обычный клиент не может
 * (удаление в бакете подписей закрыто — улика): оставалась сирота.
 */
async function loadSigningTarget(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  briefingId: string,
  participantId: string,
) {
  const { data, error } = await supabase
    .from("staff_briefing_participants")
    .select("employee_id, status, employees(full_name), staff_briefings!inner(status)")
    .eq("id", participantId)
    .eq("briefing_id", briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new ActionError(explainDbError(error));
  if (!data) throw new ActionError("errNoRightsHere");
  const parentRaw = data.staff_briefings as unknown as { status: string } | { status: string }[] | null;
  const parent = Array.isArray(parentRaw) ? parentRaw[0] : parentRaw;
  if (parent?.status !== "draft") throw new ActionError("briefingClosedImmutable");
  if (data.status !== "pending") throw new ActionError("briefingSignatureImmutable");
  const employeeRaw = data.employees as unknown as { full_name: string } | { full_name: string }[] | null;
  const employee = Array.isArray(employeeRaw) ? employeeRaw[0] : employeeRaw;
  return { employeeId: data.employee_id as string, signerName: employee?.full_name ?? "" };
}

/**
 * Закрыть ведомость на ОДНОГО человека, как только под ней стоит подпись:
 * приёмную (155) и поимённую ровно с одним участником (200).
 *
 * Зачем автоматически. Охватом считается только подпись в ЗАКРЫТОЙ ведомости
 * (`isCountedCoverage`). Без этого шага человек подписывает все четыре темы, а
 * карточка продолжает показывать «не проведён», напоминания — краснеть, и
 * Nachweis не выгружается: кадровик решает, что не сработало, и проводит
 * инструктаж второй раз. Формат («очно») проставлен ещё при создании, потому
 * что приём — это и есть очная беседа, так что шлагбаум закрытия проходится.
 *
 * Только на одного: в групповой ведомости закрытие — решение человека, он ведёт
 * обход и сам знает, все ли отмечены, а после закрытия подпись не отменить —
 * только аннулировать всю ведомость с подписями остальных (находка F8). Здесь
 * участник один, и ждать нечего.
 *
 * Не кидает: подпись уже стоит, и сказать человеку «не сохранилось» было бы
 * неправдой. Незакрытая ведомость видна на экране и закрывается вручную.
 */
async function closeHireBriefingIfSigned(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  actorId: string,
  briefingId: string,
) {
  const { data: briefing, error } = await supabase
    .from("staff_briefings")
    .select(
      "hire_employee_id, participant_mode, status, category, delivery_mode, comprehension_checked, questions_logged",
    )
    .eq("id", briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error || !briefing) {
    console.error("closeHireBriefingIfSigned: ведомость не прочитана", error?.message);
    return;
  }
  if (briefing.status !== "draft") return;
  const isHire = Boolean(briefing.hire_employee_id);
  if (!isHire && briefing.participant_mode !== "people") return;

  const rows = await readAll<{ status: BriefingParticipantStatus; signature_path: string | null }>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("status, signature_path")
      .eq("briefing_id", briefingId)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (rows.error) {
    console.error("closeHireBriefingIfSigned: ведомость участников не прочитана", rows.error.message);
    return;
  }
  // Бумажный ЛИСТ сам не закрывается (DT2): его закрывает подпись
  // проводившего с датой и временем, когда инструктаж прошёл.
  if (rows.data.some((r) => r.status === "paper" && isSheetScanPath(r.signature_path))) return;
  // Поимённая закрывается сама только при ОДНОМ живом участнике.
  if (!isHire && rows.data.filter((r) => r.status !== "voided").length !== 1) return;
  // То же правило, что у ручного закрытия: одно на оба пути, иначе они
  // разойдутся и приёмная ведомость закроется там, где обычную бы не пустили.
  if (!canClose(briefing, rows.data).ok) return;

  const { data: updated, error: closeError } = await supabase
    .from("staff_briefings")
    .update({ status: "closed" })
    .eq("id", briefingId)
    .eq("organization_id", orgId)
    .select("id");
  if (closeError || !updated?.length) {
    console.error("closeHireBriefingIfSigned: закрыть не удалось", closeError?.message);
    return;
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId,
    entityType: "staff_briefing",
    entityId: briefingId,
    action: isHire ? "closed_on_hire" : "closed_single",
    payload: {
      employee_id: briefing.hire_employee_id,
      from_status: "draft",
      to_status: "closed",
      seal: await recordSeal(orgId, briefingId, actorId),
    },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
  if (isHire) revalidatePath(`/employees/${briefing.hire_employee_id as string}`);
}

export interface SignParticipantInput {
  briefingId: string;
  participantId: string;
  dataUrl: string;
  locale: Locale;
}

/**
 * Цифровая подпись под инструктажем — улика, append-only (стражи 153). Путь в
 * Storage строится от ID СТРОКИ УЧАСТНИКА, не от сотрудника: `voided` заводит
 * НОВУЮ строку с новым id для того же человека, и повторная подпись должна
 * лечь на новый файл — путь от `employee_id` столкнулся бы со старым файлом
 * под `upsert:false` (сигнатура — улика, перезаписывать нельзя НИКОГДА, включая
 * файл уже отменённой подписи) и подписать заново было бы невозможно.
 */
export async function signParticipant(input: SignParticipantInput) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const png = parseSignatureDataUrl(input.dataUrl);
  if (!png) throw new ActionError("briefingSignatureInvalid");

  const { employeeId, signerName } = await loadSigningTarget(supabase, orgId, input.briefingId, input.participantId);
  // Метка времени в имени (L, 27.09): если прошлая попытка загрузила файл, а строка
  // не встала (remove в этом бакете — no-op), фиксированный путь под `upsert:false`
  // отказывал бы «уже есть» на каждой следующей попытке — подписать было бы нельзя.
  const path = `${orgId}/briefing/${input.briefingId}/${input.participantId}-${Date.now()}.png`;

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKETS.signatures)
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (uploadError) throw new ActionError(explainDbError(uploadError));

  const { data: updated, error } = await supabase
    .from("staff_briefing_participants")
    .update({
      status: "signed",
      signer_name: signerName,
      signature_path: path,
      confirm_locale: input.locale,
      signed_at: new Date().toISOString(),
    })
    .eq("id", input.participantId)
    .eq("organization_id", orgId)
    .select("id");
  if (error || !updated?.length) {
    // Подпись не встала строкой — файл-сирота. Обычный клиент удалить его не
    // может (удаление в бакете подписей закрыто — улика), поэтому уборка —
    // служебным ключом и только если на путь никто не ссылается (BS3).
    await removeSignatureIfUnreferenced(orgId, path);
    throw new ActionError(error ? explainDbError(error, "briefingSignatureImmutable") : "briefingSignatureImmutable");
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "signed",
    // Что изменилось: pending → signed, файл и язык подтверждения. Время —
    // строка журнала и `signed_at`, который ставит страж базы.
    payload: {
      briefing_id: input.briefingId,
      employee_id: employeeId,
      from_status: "pending",
      to_status: "signed",
      signature_path: path,
      confirm_locale: input.locale,
    },
  });
  revalidatePath(pathFor(input.briefingId));
  await closeHireBriefingIfSigned(supabase, orgId, session.userId, input.briefingId);
}

export interface MarkParticipantPaperInput {
  briefingId: string;
  participantId: string;
  /** Вырезка подписи из фото (рамка 3:1), PNG или JPEG. */
  dataUrl: string;
  /** Исходный кадр, ужатый браузером: хранится рядом, в документ не печатается. */
  sourceDataUrl: string;
  locale?: Locale | null;
}

/**
 * Подпись на бумаге (с 13.10 — фото ТОЛЬКО подписи, решение владельца): в
 * Nachweis она стоит картинкой в клетке ведомости, как подпись пальцем, а не
 * приложением со сканом листа. PDF и лист целиком сюда больше не идут — для них
 * «скан листа на всю ведомость» (`attachPaperSheet`), можно и на одного.
 *
 * Рядом с вырезкой сохраняется исходный кадр: вырезка сама не показывает, под
 * чем человек расписался, а закрытую ведомость уже не дополнить.
 */
export async function markParticipantPaper(input: MarkParticipantPaperInput) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const scan = parsePaperScanDataUrl(input.dataUrl);
  if (!scan.ok) throw new ActionError(scan.code === "too_large" ? "briefingScanTooLarge" : "briefingSignatureInvalid");
  // Не вырезка подписи, а лист или PDF (старый или подделанный клиент): в
  // клетке ведомости он был бы серым пятном.
  const check = scan.ext === "pdf" ? "not_signature" : await checkPaperSignature(scan.buf);
  if (check === "not_signature") throw new ActionError("briefingPaperSignatureOnly");
  // Рамка мимо подписи: пустой кусок бумаги подписью не засчитываем.
  if (check === "empty") throw new ActionError("briefingPaperSignatureEmpty");
  const source = parsePaperScanDataUrl(input.sourceDataUrl);
  if (!source.ok) throw new ActionError(source.code === "too_large" ? "briefingScanTooLarge" : "briefingSignatureInvalid");
  if (source.ext === "pdf") throw new ActionError("briefingPaperSignatureOnly");

  const { employeeId, signerName } = await loadSigningTarget(supabase, orgId, input.briefingId, input.participantId);
  // Метка времени в имени — как у подписи пальцем: сирота прошлой неудачной
  // попытки не должна навсегда занимать путь под `upsert:false`.
  const path = `${orgId}/briefing/${input.briefingId}/paper-sig-${input.participantId}-${Date.now()}.${scan.ext}`;
  const sourcePath = paperSourcePath(path);

  const bucket = supabase.storage.from(STORAGE_BUCKETS.signatures);
  const { error: uploadError } = await bucket.upload(path, scan.buf, { contentType: scan.contentType, upsert: false });
  if (uploadError) throw new ActionError(explainDbError(uploadError));
  const { error: sourceError } = await bucket.upload(sourcePath, source.buf, { contentType: source.contentType, upsert: false });
  if (sourceError) {
    await removeSignatureIfUnreferenced(orgId, path);
    throw new ActionError(explainDbError(sourceError));
  }

  const { data: updated, error } = await supabase
    .from("staff_briefing_participants")
    .update({
      status: "paper",
      signer_name: signerName,
      signature_path: path,
      confirm_locale: input.locale ?? null,
      signed_at: new Date().toISOString(),
    })
    .eq("id", input.participantId)
    .eq("organization_id", orgId)
    .select("id");
  if (error || !updated?.length) {
    await removeSignatureIfUnreferenced(orgId, path);
    await removeSignatureIfUnreferenced(orgId, sourcePath);
    throw new ActionError(error ? explainDbError(error, "briefingSignatureImmutable") : "briefingSignatureImmutable");
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "marked_paper",
    payload: {
      briefing_id: input.briefingId,
      employee_id: employeeId,
      from_status: "pending",
      to_status: "paper",
      signature_path: path,
    },
  });
  revalidatePath(pathFor(input.briefingId));
  // Бумажный путь закрывается так же: новичок мог расписаться на распечатке, и
  // скан — такое же доказательство, как подпись пальцем на экране.
  await closeHireBriefingIfSigned(supabase, orgId, session.userId, input.briefingId);
}

export async function markParticipantAbsent(input: { briefingId: string; participantId: string; reason?: string }) {
  const session = await requireBriefingAccess();
  assertLength(input.reason, MAX_REASON);
  const supabase = await createClient();
  const orgId = session.organization.id;

  // Только из `pending`: подпись или скан отметкой отсутствия не перекрывают
  // (страж 153 отказал бы, но человек прочёл бы «нет прав»).
  const { data: updated, error } = await supabase
    .from("staff_briefing_participants")
    .update({ status: "absent", absent_reason: input.reason?.trim() || null })
    .eq("id", input.participantId)
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "marked_absent",
    // Текст причины в журнал не пишем: там бывает «krank» — сведения о здоровье
    // (ст. 9 DSGVO) не место в журнале действий. Сама причина — в строке.
    payload: { briefing_id: input.briefingId, from_status: "pending", to_status: "absent", has_reason: Boolean(input.reason?.trim()) },
  });
  revalidatePath(pathFor(input.briefingId));
}

/**
 * Вернуть отсутствовавшего в список: человек пришёл позже, и его надо подписать.
 *
 * Без этого отметка «Отсутствовал» была тупиком — единственным выходом было
 * аннулировать всю ведомость и собирать подписи заново. Причина отсутствия
 * стирается: иначе она оставалась в строке и печаталась в документе как
 * «Подписал · krank».
 *
 * Только из `absent`: подпись и бумага — улика, их обратный путь другой
 * (отмена подписи с причиной, отдельной строкой), и страж базы такую правку
 * всё равно не пропустит.
 */
export async function reopenParticipant(input: { briefingId: string; participantId: string }) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: updated, error } = await supabase
    .from("staff_briefing_participants")
    .update({ status: "pending", absent_reason: null })
    .eq("id", input.participantId)
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .eq("status", "absent")
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "reopened",
    payload: { briefing_id: input.briefingId, from_status: "absent", to_status: "pending" },
  });
  revalidatePath(pathFor(input.briefingId));
}

/**
 * Отменённая подпись остаётся уликой навсегда (терминальный `voided`, страж не
 * даёт её тронуть). «Подписать заново» — НОВАЯ строка `pending` для того же
 * сотрудника: частичный уникальный индекс (153) это разрешает, т.к. voided-
 * строка ему не мешает, а новый id строки уводит следующую подпись на новый
 * путь в Storage (см. `signParticipant`) — старый файл остаётся в бакете как
 * след исправления, не как утечка.
 */
export async function voidParticipantSignature(input: { briefingId: string; participantId: string; reason: string }) {
  const session = await requireBriefingAccess();
  const reason = input.reason?.trim();
  if (!reason) throw new ActionError("errFieldMissing");
  assertLength(reason, MAX_REASON);
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: current, error: readError } = await supabase
    .from("staff_briefing_participants")
    .select("employee_id, job_role, cycle_months, status, signature_path, signed_at")
    .eq("id", input.participantId)
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!current) throw new ActionError("errNoRightsHere");
  // Отменить можно только подпись или скан — не пустую строку и не уже
  // отменённую (иначе «Подписать заново» плодило бы лишние строки).
  if (current.status !== "signed" && current.status !== "paper") throw new ActionError("briefingSignatureImmutable");

  const { data: voided, error } = await supabase
    .from("staff_briefing_participants")
    .update({ status: "voided", void_reason: reason })
    .eq("id", input.participantId)
    .eq("organization_id", orgId)
    .in("status", ["signed", "paper"])
    .select("id, voided_at");
  if (error) throw new ActionError(explainDbError(error));
  if (!voided?.length) throw new ActionError("errNoRightsHere");

  const { data: fresh, error: reinsertError } = await supabase
    .from("staff_briefing_participants")
    .insert({
      organization_id: orgId,
      briefing_id: input.briefingId,
      employee_id: current.employee_id,
      job_role: current.job_role,
      cycle_months: current.cycle_months,
      status: "pending" as const,
    })
    .select("id")
    .single();
  if (reinsertError) throw new ActionError(explainDbError(reinsertError));

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "voided",
    // Что было и что стало: отменённая подпись (файл и время остаются в
    // строке навсегда), причина и новая строка для повторной подписи.
    payload: {
      briefing_id: input.briefingId,
      reason,
      from_status: current.status,
      to_status: "voided",
      signature_path: current.signature_path,
      signed_at: current.signed_at,
      new_participant_id: fresh?.id ?? null,
    },
  });
  revalidatePath(pathFor(input.briefingId));
}

/** Всех оставшихся `pending` — разом в `absent` (конец обхода: кто не пришёл). */
export async function markRemainingAbsent(input: { briefingId: string; reason: string }) {
  const session = await requireBriefingAccess();
  const reason = input.reason?.trim();
  if (!reason) throw new ActionError("errFieldMissing");
  assertLength(reason, MAX_REASON);
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: updated, error } = await supabase
    .from("staff_briefing_participants")
    .update({ status: "absent", absent_reason: reason })
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .select("id");
  if (error) throw new ActionError(explainDbError(error));

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "marked_remaining_absent",
    // Без текста причины — как у отметки по одному (ст. 9 DSGVO).
    payload: {
      from_status: "pending",
      to_status: "absent",
      participant_ids: (updated ?? []).map((r) => r.id),
      count: updated?.length ?? 0,
    },
  });
  revalidatePath(pathFor(input.briefingId));
  return { count: updated?.length ?? 0 };
}

// ---------------------------------------------------------------------------
// Закрытие, аннулирование, удаление, пересчёт состава
// ---------------------------------------------------------------------------

// Отдельного действия «записать формат и отметки» больше нет: его роль забрал
// `closeBriefing` с полем `proof`. Двумя шагами при отказе оставался черновик с
// форматом, которым инструктаж не проводили, и запись в журнале о «поставленном
// подтверждении» без закрытия. Теперь правило проверяется до записи, одним
// вызовом (ревью 17.09).

/**
 * `canClose` объясняет отказ теми же кодами, что вернёт страж БД при гонке
 * (два человека закрывают одновременно) — см. explainDbError. Порядок:
 * приложение первым, база — последняя линия. Ведомость читаем через `readAll`
 * (не голый `.select()`): роспуск за тысячу человек не должен молча обрезаться
 * до первой тысячи и пропустить `pending`, из-за которого `canClose` обязан
 * отказать.
 */
export async function closeBriefing(input: {
  briefingId: string;
  /**
   * Формат и отметки, если их задают тем же действием, что закрывает. Так и
   * делает шаг закрытия: иначе при отказе (например, «опасные вещества только
   * очно») формат уже записан, а ведомость осталась черновиком — в записи
   * навсегда остался бы формат, которым инструктаж не проводили.
   */
  proof?: {
    deliveryMode: BriefingDeliveryMode;
    comprehensionChecked: boolean;
    comprehensionNote?: string;
    questionsLogged: boolean;
  };
  /**
   * Бумажный лист (DT2): когда инструктаж прошёл на самом деле — дата и время
   * в поясе организации — и подпись проводившего (PNG data URL). Для
   * ведомости с листом обязательны; для остальных — необязательны.
   */
  held?: { date: string; time: string };
  instructorSignature?: string | null;
}) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const today = todayIn(tz);

  if (input.proof && !BRIEFING_DELIVERY_MODES.includes(input.proof.deliveryMode)) {
    throw new ActionError("errValueUnsupported");
  }
  assertLength(input.proof?.comprehensionNote, MAX_NOTE);

  const { data: stored, error: briefingError } = await supabase
    .from("staff_briefings")
    .select(
      "category, delivery_mode, comprehension_checked, questions_logged, status, briefing_date, job_roles, participant_mode, hire_employee_id",
    )
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (briefingError) throw new ActionError(explainDbError(briefingError));
  if (!stored) throw new ActionError("errNoRightsHere");
  if (stored.status !== "draft") throw new ActionError("briefingClosedImmutable");

  // Проверяем то, что БУДЕТ записано, и только потом пишем: правило одно
  // (canClose), а порядок «сначала проверить» не оставляет следа от неудачной
  // попытки.
  const briefing = input.proof
    ? {
        ...stored,
        delivery_mode: input.proof.deliveryMode,
        comprehension_checked: input.proof.comprehensionChecked,
        questions_logged: input.proof.questionsLogged,
      }
    : stored;

  const rowsResult = await readAll<{
    status: BriefingParticipantStatus;
    employee_id: string;
    signature_path: string | null;
  }>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("status, employee_id, signature_path")
      .eq("briefing_id", input.briefingId)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (rowsResult.error) throw new ActionError(explainDbError(rowsResult.error));

  const verdict = canClose(briefing, rowsResult.data);
  if (!verdict.ok) throw new ActionError(verdict.code);

  // Бумажный лист (DT2): ведомость закрывает подпись проводившего, и в этот
  // момент он ставит дату и время, когда инструктаж прошёл. Без них подписи
  // «на бумаге» получили бы в Nachweis день загрузки скана — а это не день
  // инструктажа.
  const sheet = rowsResult.data.some((r) => r.status === "paper" && isSheetScanPath(r.signature_path));
  const wantsHeld = Boolean(input.held || input.instructorSignature);
  if (sheet && (!input.held || !input.instructorSignature)) throw new ActionError("briefingHeldRequired");

  let heldAt: string | null = null;
  let newDate = stored.briefing_date as string;
  let signaturePng: Buffer | null = null;
  if (wantsHeld) {
    if (!input.held || !input.instructorSignature) throw new ActionError("briefingHeldRequired");
    heldAt = heldAtIso(input.held.date, input.held.time, tz);
    const problem = heldAtProblem(heldAt, input.held.date, today, new Date());
    if (problem === "invalid") throw new ActionError("errDateInvalid");
    if (problem === "future") throw new ActionError("briefingHeldInvalid");
    signaturePng = parseSignatureDataUrl(input.instructorSignature);
    if (!signaturePng) throw new ActionError("briefingSignatureInvalid");
    newDate = input.held.date;
  }
  // Будущая дата у черновика (заведён до DT7) не закрывается как есть.
  if (newDate > today) throw new ActionError("briefingDateFuture");

  // Дата сдвинулась — состав обязан остаться правдой на НОВУЮ дату: строка
  // охвата в Nachweis утверждает «все, кто работал в этот день» (роли) или
  // «выбранные, работавшие в этот день» (поимённо и приём).
  if (newDate !== stored.briefing_date) {
    const employees = await query.getBriefingEmployees(supabase, orgId);
    const alive = rowsResult.data.filter((r) => r.status !== "voided");
    const aliveIds = new Set(alive.map((r) => r.employee_id));
    if (stored.participant_mode === "people" || stored.hire_employee_id) {
      const byId = new Map(employees.map((e) => [e.id, e]));
      if (alive.some((r) => !byId.get(r.employee_id) || !eligibleFor(byId.get(r.employee_id)!, newDate))) {
        throw new ActionError("briefingPickNotEligible");
      }
    } else {
      const expected = participantsFor(employees, stored.job_roles as JobRole[], newDate).included.map(
        (r) => r.employee_id,
      );
      if (expected.length !== aliveIds.size || expected.some((id) => !aliveIds.has(id))) {
        throw new ActionError("briefingHeldRoster");
      }
    }
  }

  // Подпись проводившего — в папку этой ведомости (политика бакета пускает
  // только черновик своей организации с правом compliance: edit).
  let instructorPath: string | null = null;
  if (signaturePng) {
    instructorPath = `${orgId}/briefing/${input.briefingId}/instructor-${Date.now()}.png`;
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKETS.signatures)
      .upload(instructorPath, signaturePng, { contentType: "image/png", upsert: false });
    if (uploadError) throw new ActionError(explainDbError(uploadError));
  }

  const { data: updated, error } = await supabase
    .from("staff_briefings")
    .update({
      status: "closed",
      ...(input.proof
        ? {
            delivery_mode: input.proof.deliveryMode,
            comprehension_checked: input.proof.comprehensionChecked,
            comprehension_note: input.proof.comprehensionNote?.trim() ?? "",
            questions_logged: input.proof.questionsLogged,
          }
        : {}),
      ...(heldAt
        ? { held_at: heldAt, instructor_signature_path: instructorPath, briefing_date: newDate }
        : {}),
    })
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .eq("status", "draft")
    .select("id, closed_at, instructor_signed_at");
  if (error || !updated?.length) {
    if (instructorPath) await removeSignatureIfUnreferenced(orgId, instructorPath);
    if (error) throw new ActionError(explainDbError(error));
    throw new ActionError("errNoRightsHere");
  }

  // Отпечаток содержания закрытой ведомости — в хэш-журнал (спек § 16).
  const seal = await recordSeal(orgId, input.briefingId, session.userId);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "closed",
    // Что было → что стало. Время закрытия и подписи проводившего ставит
    // страж базы; здесь — то, что их сопровождает.
    payload: {
      from_status: "draft",
      to_status: "closed",
      ...(input.proof
        ? {
            delivery_mode: { from: stored.delivery_mode, to: input.proof.deliveryMode },
            comprehension_checked: { from: stored.comprehension_checked, to: input.proof.comprehensionChecked },
            questions_logged: { from: stored.questions_logged, to: input.proof.questionsLogged },
          }
        : {}),
      ...(heldAt
        ? {
            held_at: heldAt,
            briefing_date: { from: stored.briefing_date, to: newDate },
            instructor_signature_path: instructorPath,
            instructor_signed_at: updated[0].instructor_signed_at ?? null,
            paper_sheet: sheet,
          }
        : {}),
      closed_at: updated[0].closed_at ?? null,
      seal,
    },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
  revalidatePath(pathFor(input.briefingId));
}

/**
 * Аннулировать можно и `draft`, и `closed` — для черновика с подписями это
 * единственный обратный путь: удалить его `deleteDraftBriefing` откажет
 * (`briefingHasSignatures`), а стереть живую подпись не даст страж. Оба
 * перехода стражи 153 фиксируют временем и автором (`annulled_at`/`annulled_by`).
 */
export async function annulBriefing(input: { briefingId: string; reason: string }) {
  const session = await requireBriefingAccess();
  const reason = input.reason?.trim();
  if (!reason) throw new ActionError("briefingAnnulReasonRequired");
  assertLength(reason, MAX_REASON);
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: current, error: readError } = await supabase
    .from("staff_briefings")
    .select("status")
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!current) throw new ActionError("errNoRightsHere");
  if (current.status !== "draft" && current.status !== "closed") {
    throw new ActionError("briefingAlreadyAnnulled");
  }

  const { data: updated, error } = await supabase
    .from("staff_briefings")
    .update({ status: "annulled", annul_reason: reason })
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "annulled",
    payload: { reason, from_status: current.status, to_status: "annulled" },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
  revalidatePath(pathFor(input.briefingId));
}

/**
 * Только черновик без единой подписи/скана/отмены — иначе `briefingHasSignatures`.
 *
 * Строки ведомости удаляются ПЕРВЫМИ, отдельным запросом, и только потом —
 * сам черновик. Если удалить сразу родителя, FK-каскад удаляет участников
 * стражом `staff_briefing_participants_guard`, а тот при ЛЮБОМ DELETE заново
 * читает статус родителя запросом `select ... from staff_briefings where id =
 * ...` — и в кортеже каскадного удаления эта строка уже не видна (проверено
 * psql: `briefing_status` приходит NULL), значит `briefing_status is distinct
 * from 'draft'` истинно, и страж бросает `briefing_closed_immutable` на
 * ровном месте. Удаляя детей, пока родитель ещё жив и виден стражу как
 * `draft`, тот же страж пропускает их штатно.
 */
export async function deleteDraftBriefing(input: { briefingId: string }) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const rowsResult = await readAll<{ status: BriefingParticipantStatus; employee_id: string }>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("status, employee_id")
      .eq("briefing_id", input.briefingId)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (rowsResult.error) throw new ActionError(explainDbError(rowsResult.error));
  if (rowsResult.data.some((r) => r.status !== "pending")) throw new ActionError("briefingHasSignatures");

  const { error: participantsError } = await supabase
    .from("staff_briefing_participants")
    .delete()
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .select("id");
  if (participantsError) throw new ActionError(explainDbError(participantsError));

  const { data: removed, error } = await supabase
    .from("staff_briefings")
    .delete()
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!removed?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "deleted",
    // Что ушло: только неотмеченные строки (подписанный черновик удалить нельзя).
    payload: {
      from_status: "draft",
      participants_removed: rowsResult.data.length,
      employee_ids: rowsResult.data.map((r) => r.employee_id),
    },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
}

/**
 * Пересчитывает состав по актуальным сотрудникам и текущим `job_roles`/
 * `briefing_date` черновика. Подписавший, выпавший из нового набора, блокирует
 * пересчёт целиком (`briefingRecomposeSigned`, имена — в журнал): удалить
 * живую подпись всё равно не даст страж, а молча оставить её «вне ведомости»
 * означало бы недостоверный протокол.
 */
export async function recomposeParticipants(input: { briefingId: string }) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: briefing, error: briefingError } = await supabase
    .from("staff_briefings")
    .select("job_roles, briefing_date, status, hire_employee_id, participant_mode")
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (briefingError) throw new ActionError(explainDbError(briefingError));
  if (!briefing) throw new ActionError("errNoRightsHere");
  if (briefing.status !== "draft") throw new ActionError("errNoRightsHere");
  // Поимённую ведомость не пересобирают по должностям (находка F2): пересборка
  // втянула бы в неё всю должность выбранных людей. Лишнего человека убирают
  // по одному — `removePendingParticipant`.
  if (briefing.participant_mode === "people") throw new ActionError("briefingPeopleNoRecompose");
  // Приёмную ведомость не пересобирают: она заведена на одного человека, а
  // пересборка считает состав ПО ДОЛЖНОСТЯМ и втянула бы в документ весь штат
  // этой должности. Страж базы такую вставку отобьёт, но сначала действие
  // успеет удалить pending-строку самого новичка (удаление и вставка — два
  // отдельных запроса, общей транзакции нет), и ведомость останется без
  // участников, то есть незакрываемой. Поэтому отказ здесь, до первой записи.
  if (briefing.hire_employee_id) throw new ActionError("briefingHireNoRecompose");

  const employees = await query.getBriefingEmployees(supabase, orgId);
  // Состав — на дату ведомости, но без тех, кто к СЕГОДНЯ уже уволен (DT1):
  // старый черновик иначе держал бы ушедшего человека `pending` навсегда —
  // подписать он уже не может, а закрыть ведомость без него нельзя.
  const today = todayIn(session.organization.timezone);
  const leftBy = new Map(employees.map((e) => [e.id, e.employed_until]));
  const included = participantsFor(
    employees,
    briefing.job_roles as JobRole[],
    briefing.briefing_date as string,
  ).included.filter((r) => {
    const until = leftBy.get(r.employee_id);
    return !until || until >= today;
  });
  const includedIds = new Set(included.map((r) => r.employee_id));

  interface CurrentParticipantRow {
    id: string;
    employee_id: string;
    status: BriefingParticipantStatus;
    employees: { full_name: string } | { full_name: string }[] | null;
  }
  const currentResult = await readAll<CurrentParticipantRow>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("id, employee_id, status, employees(full_name)")
      .eq("briefing_id", input.briefingId)
      .eq("organization_id", orgId)
      .neq("status", "voided")
      .order("id")
      .range(a, b),
  );
  if (currentResult.error) throw new ActionError(explainDbError(currentResult.error));

  const current = currentResult.data;
  const currentIds = new Set(current.map((r) => r.employee_id));

  const droppedSigned = current.filter(
    (r) => !includedIds.has(r.employee_id) && (r.status === "signed" || r.status === "paper"),
  );
  if (droppedSigned.length) {
    const names = droppedSigned.map((r) => {
      const employeeRaw = r.employees;
      const employee = Array.isArray(employeeRaw) ? employeeRaw[0] : employeeRaw;
      return employee?.full_name ?? r.employee_id;
    });
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "staff_briefing",
      entityId: input.briefingId,
      action: "recompose_blocked",
      payload: { names },
    });
    throw new ActionError("briefingRecomposeSigned");
  }

  const toRemove = current.filter((r) => !includedIds.has(r.employee_id) && r.status === "pending").map((r) => r.id);
  const toAdd = included.filter((r) => !currentIds.has(r.employee_id));

  // Реальное число удалённых строк — из `.select("id")` результата DELETE, не
  // из длины запроса toRemove: политика/страж могли молча отказать части
  // строк (ноль строк без ошибки), и журнал не должен рапортовать больше, чем
  // случилось на самом деле.
  let removedCount = 0;
  if (toRemove.length) {
    const { data: removedRows, error } = await supabase
      .from("staff_briefing_participants")
      .delete()
      .in("id", toRemove)
      .eq("organization_id", orgId)
      .select("id");
    if (error) throw new ActionError(explainDbError(error));
    removedCount = removedRows?.length ?? 0;
  }
  if (toAdd.length) {
    const rows = toAdd.map((r) => ({
      organization_id: orgId,
      briefing_id: input.briefingId,
      employee_id: r.employee_id,
      job_role: r.job_role,
      cycle_months: r.cycle_months,
      status: "pending" as const,
    }));
    const { error } = await supabase.from("staff_briefing_participants").insert(rows);
    if (error) throw new ActionError(explainDbError(error));
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "recomposed",
    payload: {
      added: toAdd.length,
      removed: removedCount,
      added_employee_ids: toAdd.map((r) => r.employee_id),
      removed_participant_ids: toRemove,
    },
  });
  revalidatePath(pathFor(input.briefingId));
  return { added: toAdd.length, removed: removedCount };
}

/**
 * Убрать из черновика ОДНОГО неотмеченного участника (находка F7): в поимённой
 * ведомости по ошибке выбрали не того человека, а пересборки у неё нет.
 *
 * Только `pending` и только в черновике — ровно то, что разрешает страж 153
 * (подпись, скан, отметка отсутствия — улика или след, их не удаляют). Исход
 * решает `.select("id")` результата DELETE: отказ политики или стража — ноль
 * строк без ошибки, и сказать «убрали», когда ничего не случилось, нельзя.
 */
export async function removePendingParticipant(input: { briefingId: string; participantId: string }) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: briefing, error: readError } = await supabase
    .from("staff_briefings")
    .select("status, participant_mode")
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!briefing) throw new ActionError("errNoRightsHere");
  if (briefing.status !== "draft") throw new ActionError("briefingClosedImmutable");
  // Только поимённая (DT9): в ведомости по должностям состав правит пересборка,
  // и человек, убранный руками, вернулся бы при следующей — а строка охвата в
  // Nachweis («все, кто работал по должностям X») стала бы неправдой.
  if (briefing.participant_mode !== "people") throw new ActionError("briefingRemoveRolesMode");

  const { data: removed, error } = await supabase
    .from("staff_briefing_participants")
    .delete()
    .eq("id", input.participantId)
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .select("id, employee_id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк: участник уже подписал/отмечен (улику не удаляют) или чужой.
  if (!removed?.length) throw new ActionError("briefingParticipantNotRemovable");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "participant_removed",
    payload: {
      participant_id: input.participantId,
      employee_id: removed[0].employee_id,
      from_status: "pending",
    },
  });
  revalidatePath(pathFor(input.briefingId));
  revalidatePath(BRIEFINGS_LIST_PATH);
}

export interface AttachPaperSheetInput {
  briefingId: string;
  /** Путь объекта, который браузер положил в `signatures/<org>/briefing/<id>/sheet/`. */
  path: string;
  /**
   * Кто расписался на этом листе — строки ведомости со статусом `pending`.
   * Обязателен и не пуст (DT9): «пусто = все» отмечало весь остаток молча, и
   * человек, которого на листе нет, получал подпись «на бумаге». «Все N» —
   * явный выбор на экране.
   */
  participantIds: string[];
}

/**
 * Один скан бумажного подписного листа на всю ведомость (ответ владельца 28.09,
 * п. 7): фирма вносит историю до KEPwise или проводит инструктаж по бумажному
 * Teilnehmerliste, и сканировать один и тот же лист на каждого из сорока
 * человек бессмысленно.
 *
 * Файл кладёт браузер напрямую в бакет (лимит тела server action 2 МБ, а скан
 * листа — 3–10 МБ); сюда приходит только путь. Прежде чем связать его с
 * подписями, сервер сверяет: папка этой ведомости своей организации, объект на
 * месте, размер в пределах, а первые байты — действительно PDF, JPEG или PNG
 * (`verifySheetScan`). Неподходящий объект убирается сразу.
 *
 * Каждый выбранный участник получает `paper` и ссылку на ОДИН и тот же файл —
 * правило охвата, Nachweis и обратный путь («Отменить подпись» → новая строка)
 * остаются прежними. Прежний путь «скан на одного» (`markParticipantPaper`)
 * работает как раньше.
 */
export async function attachPaperSheet(input: AttachPaperSheetInput) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  if (typeof input.briefingId !== "string" || !UUID_RE.test(input.briefingId)) {
    throw new ActionError("errNoRightsHere");
  }
  const ids = Array.isArray(input.participantIds) ? [...new Set(input.participantIds)] : [];
  if (ids.length === 0) throw new ActionError("briefingSheetPickRequired");
  if (ids.length > MAX_PEOPLE || ids.some((id) => typeof id !== "string" || !UUID_RE.test(id))) {
    throw new ActionError("errValueUnsupported");
  }

  const { data: briefing, error: readError } = await supabase
    .from("staff_briefings")
    .select("status")
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!briefing) throw new ActionError("errNoRightsHere");
  if (briefing.status !== "draft") throw new ActionError("briefingClosedImmutable");

  // Лист, который УЖЕ приложен (подписи на него ссылаются), второй раз не
  // принимаем и — главное — не трогаем (BS1): все уборки ниже идут служебным
  // ключом, и путь из браузера стёр бы доказательство. Проверка — до сверки
  // файла, которая сама умеет убирать неподходящее.
  const folder = briefingSheetFolder(orgId, input.briefingId);
  if (typeof input.path !== "string" || !input.path.startsWith(folder)) throw new ActionError("Forbidden");
  const referenced = await signatureReferenced(orgId, input.path);
  if (referenced === null) throw new ActionError("errUploadFailed");
  if (referenced) throw new ActionError("briefingSheetAlreadyUsed");

  // Путь, наличие, размер, тип и сигнатура файла — до первой записи.
  await verifySheetScan(input.path, folder);

  interface PendingRow {
    id: string;
    employee_id: string;
    employees: { full_name: string } | { full_name: string }[] | null;
  }
  const pendingRes = await readAll<PendingRow>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("id, employee_id, employees(full_name)")
      .eq("briefing_id", input.briefingId)
      .eq("organization_id", orgId)
      .eq("status", "pending")
      .order("id")
      .range(a, b),
  );
  if (pendingRes.error) {
    await removeSignatureIfUnreferenced(orgId, input.path);
    throw new ActionError(explainDbError(pendingRes.error));
  }
  const targets = pendingRes.data.filter((r) => ids.includes(r.id));
  // Выбран кто-то, кто уже не `pending` (подписал на планшете, пока грузился
  // лист), — не отмечаем никого молча наполовину.
  if (targets.length === 0 || targets.length !== ids.length) {
    await removeSignatureIfUnreferenced(orgId, input.path);
    throw new ActionError("briefingSheetNobody");
  }

  const signedAt = new Date().toISOString();
  let marked = 0;
  // Имя подписавшего у каждого своё, поэтому строки обновляются по одной;
  // пачками по 10 параллельно, чтобы лист на сорок человек не шёл сорок
  // последовательных запросов.
  for (let i = 0; i < targets.length; i += 10) {
    const results = await Promise.all(
      targets.slice(i, i + 10).map((row) => {
        const employee = Array.isArray(row.employees) ? row.employees[0] : row.employees;
        return supabase
          .from("staff_briefing_participants")
          .update({
            status: "paper",
            signer_name: employee?.full_name ?? "",
            signature_path: input.path,
            confirm_locale: null,
            signed_at: signedAt,
          })
          .eq("id", row.id)
          .eq("organization_id", orgId)
          .eq("status", "pending")
          .select("id");
      }),
    );
    for (const r of results) {
      if (r.error) console.error("attachPaperSheet: строка не отмечена", r.error.message);
      marked += r.data?.length ?? 0;
    }
  }
  if (marked === 0) {
    // Ни одна строка не встала — файл ни на что не ссылается: убираем (с той
    // же сверкой ссылок — параллельный вызов мог успеть привязать тот же путь).
    await removeSignatureIfUnreferenced(orgId, input.path);
    throw new ActionError("briefingSignatureImmutable");
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: input.briefingId,
    action: "paper_sheet_attached",
    payload: {
      path: input.path,
      marked,
      requested: targets.length,
      participant_ids: targets.map((r) => r.id),
      from_status: "pending",
      to_status: "paper",
    },
  });
  revalidatePath(pathFor(input.briefingId));
  revalidatePath(BRIEFINGS_LIST_PATH);
  // Сам лист ведомость не закрывает (DT2): закрывает подпись проводившего с
  // датой и временем, когда инструктаж прошёл.
  // Часть строк могла не встать (гонка с подписью на планшете) — говорим, сколько.
  return { marked, requested: targets.length };
}

// ---------------------------------------------------------------------------
// Чтения (гард — hasModuleAccess, без биллинг-гейта: смотреть можно и read-only)
// ---------------------------------------------------------------------------

export async function listBriefings() {
  const session = await requireBriefingRead();
  const supabase = await createClient();
  return query.listBriefings(supabase, session.organization.id);
}

export async function getBriefing(input: { id: string }) {
  const session = await requireBriefingRead();
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [briefing, participants] = await Promise.all([
    query.getBriefing(supabase, orgId, input.id),
    query.getRoundList(supabase, orgId, input.id),
  ]);
  if (!briefing) return null;
  return { briefing, participants };
}

export async function getRoundList(input: { briefingId: string }) {
  const session = await requireBriefingRead();
  const supabase = await createClient();
  return query.getRoundList(supabase, session.organization.id, input.briefingId);
}

export async function getCoverage() {
  const session = await requireBriefingRead();
  const supabase = await createClient();
  const orgId = session.organization.id;
  return query.getCoverage(supabase, orgId, todayIn(session.organization.timezone));
}
