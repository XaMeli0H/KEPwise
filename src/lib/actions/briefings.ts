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
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { parsePaperScanDataUrl } from "@/lib/briefings/paper-scan";
import { canClose, cycleMonths, participantsFor } from "@/lib/briefings/rules";
import { isMandatory } from "@/lib/briefings/presets";
import * as query from "@/lib/briefings/query";
import { copyTemplateToOrg, findTemplate } from "@/lib/briefings/template-copy-server";
import {
  BRIEFING_DELIVERY_MODES,
  JOB_ROLES,
  type BriefingCategory,
  type BriefingDeliveryMode,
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
  if (!canEditModule(session, "compliance")) throw new ActionError("Forbidden");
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
export async function createBriefing(input: CreateBriefingInput) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const jobRoles = input.job_roles ?? [];
  if (jobRoles.length === 0) throw new ActionError("errFieldMissing");
  if (jobRoles.some((r) => !JOB_ROLES.includes(r))) throw new ActionError("errValueUnsupported");
  if (!input.title?.trim()) throw new ActionError("errFieldMissing");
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
  if (input.material_template_id) {
    const template = await findTemplate(supabase, input.material_template_id);
    if (!template) throw new ActionError("errTemplateMissing");
    // Тема образца обязана совпадать с темой ведомости. Id редакции живёт в
    // браузере и переживает смену темы в форме, если её забыли сбросить: без
    // этой сверки под «Защитой данных» оказывался водительский бланк, а
    // Nachweis печатал бы, что учили именно по нему.
    if (!templateFitsTopic(template, input.category, input.material_variant)) {
      throw new ActionError("errTemplateMismatch");
    }
    materialTemplateId = template.id;
    // Свой файл сильнее образца: если форма прислала и путь, и id редакции,
    // копию не делаем — иначе она тут же осталась бы сиротой.
    if (!materialPath) {
      const copy = await copyTemplateToOrg(orgId, template);
      materialPath = copy.path;
      materialName = copy.name;
    }
  }

  const employees = await query.getBriefingEmployees(supabase, orgId);
  const { included } = participantsFor(employees, jobRoles, input.briefing_date);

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
  if (briefingError || !briefing) throw new ActionError(explainDbError(briefingError ?? {}));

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
    if (participantsError) throw new ActionError(explainDbError(participantsError));
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing",
    entityId: briefing.id as string,
    action: "created",
    payload: { category: input.category, job_roles: jobRoles, participants: included.length },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
  return { id: briefing.id as string, participants: included.length };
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
  if (input.topics.some((topic) => !isMandatory(topic.category))) {
    throw new ActionError("errValueUnsupported");
  }
  if (input.topics.some((topic) => !topic.title?.trim())) throw new ActionError("errFieldMissing");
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
  if (employee.archived_at) throw new ActionError("errValueUnsupported");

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
        delivery_mode: "praesenz" as const,
        status: "draft" as const,
        created_by: session.userId,
      })
      .select("id")
      .single();
    if (briefingError || !briefing) throw new ActionError(explainDbError(briefingError ?? {}));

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
    if (participantError || !participant) throw new ActionError(explainDbError(participantError ?? {}));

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

async function loadSigningTarget(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  briefingId: string,
  participantId: string,
) {
  const { data, error } = await supabase
    .from("staff_briefing_participants")
    .select("employee_id, employees(full_name)")
    .eq("id", participantId)
    .eq("briefing_id", briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new ActionError(explainDbError(error));
  if (!data) throw new ActionError("errNoRightsHere");
  const employeeRaw = data.employees as unknown as { full_name: string } | { full_name: string }[] | null;
  const employee = Array.isArray(employeeRaw) ? employeeRaw[0] : employeeRaw;
  return { employeeId: data.employee_id as string, signerName: employee?.full_name ?? "" };
}

/**
 * Закрыть приёмную ведомость, как только под ней стоит подпись.
 *
 * Зачем автоматически. Охватом считается только подпись в ЗАКРЫТОЙ ведомости
 * (`isCountedCoverage`). Без этого шага человек подписывает все четыре темы, а
 * карточка продолжает показывать «не проведён», напоминания — краснеть, и
 * Nachweis не выгружается: кадровик решает, что не сработало, и проводит
 * инструктаж второй раз. Формат («очно») проставлен ещё при создании, потому
 * что приём — это и есть очная беседа, так что шлагбаум закрытия проходится.
 *
 * Только приёмную: в обычной ведомости закрытие — решение человека, он ведёт
 * обход и сам знает, все ли отмечены. Здесь участник один, и ждать нечего.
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
    .select("hire_employee_id, status, category, delivery_mode, comprehension_checked, questions_logged")
    .eq("id", briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error || !briefing) {
    console.error("closeHireBriefingIfSigned: ведомость не прочитана", error?.message);
    return;
  }
  if (!briefing.hire_employee_id || briefing.status !== "draft") return;

  const rows = await readAll<{ status: BriefingParticipantStatus }>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("status")
      .eq("briefing_id", briefingId)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (rows.error) {
    console.error("closeHireBriefingIfSigned: ведомость участников не прочитана", rows.error.message);
    return;
  }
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
    action: "closed_on_hire",
    payload: { employee_id: briefing.hire_employee_id },
  });
  revalidatePath(BRIEFINGS_LIST_PATH);
  revalidatePath(`/employees/${briefing.hire_employee_id as string}`);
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
  const path = `${orgId}/briefing/${input.briefingId}/${input.participantId}.png`;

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
    // Подпись не встала строкой — файл-сирота в Storage хуже, чем повторная
    // загрузка. Бакет signatures не даёт delete через обычную политику
    // (подпись — улика), поэтому remove() здесь по факту чаще всего no-op;
    // это ожидаемо и не маскирует ошибку — исход решает `updated?.length`.
    await supabase.storage.from(STORAGE_BUCKETS.signatures).remove([path]);
    throw new ActionError(error ? explainDbError(error, "briefingSignatureImmutable") : "briefingSignatureImmutable");
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "signed",
    payload: { briefing_id: input.briefingId, employee_id: employeeId },
  });
  revalidatePath(pathFor(input.briefingId));
  await closeHireBriefingIfSigned(supabase, orgId, session.userId, input.briefingId);
}

export interface MarkParticipantPaperInput {
  briefingId: string;
  participantId: string;
  dataUrl: string;
  locale?: Locale | null;
}

/** Скан бумажной подписи (PNG/JPEG/PDF) — тот же путь, что цифровая, файл по id строки участника. */
export async function markParticipantPaper(input: MarkParticipantPaperInput) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const scan = parsePaperScanDataUrl(input.dataUrl);
  if (!scan.ok) throw new ActionError(scan.code === "too_large" ? "briefingScanTooLarge" : "briefingSignatureInvalid");

  const { employeeId, signerName } = await loadSigningTarget(supabase, orgId, input.briefingId, input.participantId);
  const path = `${orgId}/briefing/${input.briefingId}/paper-${input.participantId}.${scan.ext}`;

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKETS.signatures)
    .upload(path, scan.buf, { contentType: scan.contentType, upsert: false });
  if (uploadError) throw new ActionError(explainDbError(uploadError));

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
    await supabase.storage.from(STORAGE_BUCKETS.signatures).remove([path]);
    throw new ActionError(error ? explainDbError(error, "briefingSignatureImmutable") : "briefingSignatureImmutable");
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "marked_paper",
    payload: { briefing_id: input.briefingId, employee_id: employeeId },
  });
  revalidatePath(pathFor(input.briefingId));
  // Бумажный путь закрывается так же: новичок мог расписаться на распечатке, и
  // скан — такое же доказательство, как подпись пальцем на экране.
  await closeHireBriefingIfSigned(supabase, orgId, session.userId, input.briefingId);
}

export async function markParticipantAbsent(input: { briefingId: string; participantId: string; reason?: string }) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: updated, error } = await supabase
    .from("staff_briefing_participants")
    .update({ status: "absent", absent_reason: input.reason?.trim() || null })
    .eq("id", input.participantId)
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "marked_absent",
    payload: { briefing_id: input.briefingId, reason: input.reason ?? null },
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
    payload: { briefing_id: input.briefingId },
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
  const supabase = await createClient();
  const orgId = session.organization.id;

  const { data: current, error: readError } = await supabase
    .from("staff_briefing_participants")
    .select("employee_id, job_role, cycle_months")
    .eq("id", input.participantId)
    .eq("briefing_id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!current) throw new ActionError("errNoRightsHere");

  const { data: voided, error } = await supabase
    .from("staff_briefing_participants")
    .update({ status: "voided", void_reason: reason })
    .eq("id", input.participantId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!voided?.length) throw new ActionError("errNoRightsHere");

  const { error: reinsertError } = await supabase.from("staff_briefing_participants").insert({
    organization_id: orgId,
    briefing_id: input.briefingId,
    employee_id: current.employee_id,
    job_role: current.job_role,
    cycle_months: current.cycle_months,
    status: "pending" as const,
  });
  if (reinsertError) throw new ActionError(explainDbError(reinsertError));

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "staff_briefing_participant",
    entityId: input.participantId,
    action: "voided",
    payload: { briefing_id: input.briefingId, reason },
  });
  revalidatePath(pathFor(input.briefingId));
}

/** Всех оставшихся `pending` — разом в `absent` (конец обхода: кто не пришёл). */
export async function markRemainingAbsent(input: { briefingId: string; reason: string }) {
  const session = await requireBriefingAccess();
  const reason = input.reason?.trim();
  if (!reason) throw new ActionError("errFieldMissing");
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
    payload: { reason, count: updated?.length ?? 0 },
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
}) {
  const session = await requireBriefingAccess();
  const supabase = await createClient();
  const orgId = session.organization.id;

  if (input.proof && !BRIEFING_DELIVERY_MODES.includes(input.proof.deliveryMode)) {
    throw new ActionError("errValueUnsupported");
  }

  const { data: stored, error: briefingError } = await supabase
    .from("staff_briefings")
    .select("category, delivery_mode, comprehension_checked, questions_logged, status")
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

  const rowsResult = await readAll<{ status: BriefingParticipantStatus }>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("status")
      .eq("briefing_id", input.briefingId)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (rowsResult.error) throw new ActionError(explainDbError(rowsResult.error));

  const verdict = canClose(briefing, rowsResult.data);
  if (!verdict.ok) throw new ActionError(verdict.code);

  const { data: updated, error } = await supabase
    .from("staff_briefings")
    .update(
      input.proof
        ? {
            status: "closed",
            delivery_mode: input.proof.deliveryMode,
            comprehension_checked: input.proof.comprehensionChecked,
            comprehension_note: input.proof.comprehensionNote?.trim() ?? "",
            questions_logged: input.proof.questionsLogged,
          }
        : { status: "closed" },
    )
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
    action: "closed",
    payload: input.proof
      ? {
          delivery_mode: input.proof.deliveryMode,
          comprehension_checked: input.proof.comprehensionChecked,
          questions_logged: input.proof.questionsLogged,
        }
      : {},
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
    payload: { reason, from_status: current.status },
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

  const rowsResult = await readAll<{ status: BriefingParticipantStatus }>((a, b) =>
    supabase
      .from("staff_briefing_participants")
      .select("status")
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
    payload: {},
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
    .select("job_roles, briefing_date, status, hire_employee_id")
    .eq("id", input.briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (briefingError) throw new ActionError(explainDbError(briefingError));
  if (!briefing) throw new ActionError("errNoRightsHere");
  if (briefing.status !== "draft") throw new ActionError("errNoRightsHere");
  // Приёмную ведомость не пересобирают: она заведена на одного человека, а
  // пересборка считает состав ПО ДОЛЖНОСТЯМ и втянула бы в документ весь штат
  // этой должности. Страж базы такую вставку отобьёт, но сначала действие
  // успеет удалить pending-строку самого новичка (удаление и вставка — два
  // отдельных запроса, общей транзакции нет), и ведомость останется без
  // участников, то есть незакрываемой. Поэтому отказ здесь, до первой записи.
  if (briefing.hire_employee_id) throw new ActionError("briefingHireNoRecompose");

  const employees = await query.getBriefingEmployees(supabase, orgId);
  const { included } = participantsFor(employees, briefing.job_roles as JobRole[], briefing.briefing_date as string);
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
    payload: { added: toAdd.length, removed: removedCount },
  });
  revalidatePath(pathFor(input.briefingId));
  return { added: toAdd.length, removed: removedCount };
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
