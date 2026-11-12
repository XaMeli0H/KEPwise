// src/lib/actions/personnel.ts
"use server";
import { explainDbError } from "./explain-error";

import { revalidatePath } from "next/cache";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { newMark, onboardingMarkLabel } from "@/lib/personnel/onboarding-marks";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { canEditModule, canWrite, getSessionContext, hasOrgContext, isAdmin, refuseEdit } from "@/lib/auth/session";
import { isPickScope } from "@/lib/auth/scope";
import { recordAuditEvent } from "@/lib/audit/log";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { assertOwned } from "./ownership";
import { trackAction } from "@/lib/activity/track-server";
import { recomputeKmPlanLater, type ChangedDays } from "@/lib/fuel-audit/km-plan-trigger-server";
import type { DocumentType, EmploymentType, TerminationType } from "@/types/database";
import { isTerminationType } from "@/lib/personnel/termination";
import { releaseEmployeeHoldings } from "@/lib/personnel/release-server";
import { returnVehicleFirstError, vehiclesHeldBy } from "@/lib/personnel/held-vehicles-server";
import {
  accessLeftOpen,
  checkDismissalAccess,
  closeDismissalAccess,
  dismissalAccessHold,
  dismissalAccessRefusal,
  type DismissalAccessStatus,
  type DismissalHold,
} from "@/lib/personnel/dismissal-access-server";
import { releaseOnFor } from "@/lib/personnel/leaving";
import { latestDismissalScheduled } from "@/lib/personnel/dismissal-sweep-server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { dismissalScanInput, employeeDocumentRow, type EmployeeDocumentInput } from "@/lib/personnel/document-row";
import { isSickNoCertReason } from "@/lib/personnel/sick-certificate";
import { sickDatesChangedPayload } from "@/lib/personnel/sick-leave";
import { companyOrgIdsOf, isCompanySickNotePath, removeEmployeeFiles } from "@/lib/personnel/sick-notes-server";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import type { SickCertificateKind, SickNoCertificateReason } from "@/types/database";

async function requirePersonnelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "hr") ||
    canEditModule(session, "fleet");
  if (!canAccess) throw refuseEdit(session);
  return session;
}

/**
 * Больничный меняет дни по норме для курьера без тура (правило K аудита топлива) —
 * пересчёт после ответа, только если дни задевают текущий или прошлый месяц (KS1).
 */
function recomputeKmAfterSick(session: { organization: { id: string; timezone: string } | null }, changed: ChangedDays[]): void {
  const org = session.organization!;
  recomputeKmPlanLater(org.id, org.timezone, todayIn(org.timezone), "personnel: sick leave", changed);
}

// sick_leaves — запись только hr|scheduling (RLS "sick leaves write" в
// 032_access_levels.sql намеренно НЕ включает fleet, в отличие от
// employees/employee_documents): fleet видит, кто на больничном, но не
// оформляет его. requirePersonnelAccess() тут не подходит — пропустил бы
// fleet-редактора мимо app-гарда прямо на RLS-отказ.
async function requireSickLeaveAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  // Больничные закрыты для провайдера самой базой (миграция 038, ст. 9 DSGVO:
  // данные о здоровье). Проверяем и здесь, чтобы отказ пришёл объяснением, а не
  // пятисоткой из RLS: интерфейс кнопку прячет, но действие зовут и напрямую.
  if (session.isPlatformAdmin) throw new ActionError("sickProviderBlocked");
  const canAccess =
    canEditModule(session, "hr") ||
    canEditModule(session, "scheduling");
  if (!canAccess) throw refuseEdit(session);
  return session;
}

/**
 * Путь файла приходит с клиента (загрузка идёт в Storage напрямую, см.
 * document-upload.ts). Принимаем только свой префикс
 * `<org>/employee-docs/<employee>/<имя>`: иначе строка могла бы сослаться на
 * чужой объект — а удаление ниже идёт сервисным ключом, и вместе со строкой
 * исчез бы файл другой организации или снапшот вручения § 2a.
 */
function assertEmployeeFilePath(path: string, orgId: string, employeeId: string) {
  if (!isOwnedObjectPath(path, `${orgId}/employee-docs/${employeeId}/`)) {
    throw new ActionError("Forbidden");
  }
}

/**
 * Скан Krankenschein на месте в бакете — точным путём (HEAD объекта), а не
 * поиском по папке. Нет объекта — `sickCertGone`: форма сбрасывает поле, и
 * человек прикладывает файл заново. Сбой хранилища — не «файла нет»: общая
 * ошибка, повтор через минуту, строку не пишем.
 */
async function assertSickNoteExists(path: string) {
  // `exists` отвечает `false` только на 400/404 — остальные сбои он бросает сам.
  const { data } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).exists(path);
  if (!data) throw new ActionError("sickCertGone");
}

/** Скан Krankenschein — своя папка (182): та же проверка, свой префикс. */
function assertSickNotePath(path: string, orgId: string, employeeId: string) {
  if (!isOwnedObjectPath(path, `${orgId}/sick-notes/${employeeId}/`)) {
    throw new ActionError("Forbidden");
  }
}

export async function addEmployeeDocument(input: EmployeeDocumentInput & { employee_id: string }) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");
  if (input.file_path) assertEmployeeFilePath(input.file_path, orgId, input.employee_id);

  // Строку собирает общий employeeDocumentRow (тот же, что у скана увольнения);
  // вызов .from() остаётся здесь, в теле действия, — по нему qa:map видит запись.
  const { data, error } = await supabase
    .from("employee_documents")
    .insert(employeeDocumentRow(orgId, input.employee_id, input))
    .select("id")
    .single();
  if (error) {
    await trackAction(session, "addEmployeeDocument", "error:db");
    throw new ActionError(explainDbError(error));
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: data.id,
    action: "created",
    payload: { employee_id: input.employee_id, doc_type: input.doc_type },
  });
  await trackAction(session, "addEmployeeDocument", "ok");
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function updateEmployeeDocument(input: {
  id: string;
  employee_id: string;
  doc_type?: DocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  /** Новый файл (уже в Storage): старый удаляется, путь уходит в аудит. */
  file_path?: string | null;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const patch: Record<string, unknown> = {};
  if (input.doc_type !== undefined) patch.doc_type = input.doc_type;
  if (input.provider !== undefined) patch.provider = input.provider;
  if (input.number !== undefined) patch.number = input.number;
  if (input.issued_on !== undefined) patch.issued_on = input.issued_on;
  if (input.expires_on !== undefined) patch.expires_on = input.expires_on;
  let previousPath: string | null = null;
  if (input.file_path) {
    const { data: existing } = await supabase
      .from("employee_documents")
      .select("file_path, employee_id")
      .eq("id", input.id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!existing) throw new ActionError("errNoRightsHere");
    // Префикс сверяем с сотрудником СТРОКИ, а не с тем, что прислал клиент.
    assertEmployeeFilePath(input.file_path, orgId, existing.employee_id as string);
    previousPath = (existing.file_path as string | null) ?? null;
    patch.file_path = input.file_path;
  }
  const { data: updated, error } = await supabase
    .from("employee_documents")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id, employee_id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");
  if (previousPath && previousPath !== input.file_path) {
    const removed = await removeEmployeeDocFile(session, updated[0].employee_id as string, previousPath);
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "employee_document",
      entityId: input.id,
      action: "file_replaced",
      payload: {
        employee_id: input.employee_id,
        removed_file: previousPath,
        file_removed: removed,
        file_path: input.file_path,
      },
    });
  }
  revalidatePath(`/employees/${input.employee_id}`);
}

/**
 * Файл уходит вместе со строкой (как у документов машины): без строки его не
 * найдёт ни карточка, ни выгрузка, ни удаление по ст. 17 DSGVO — это не
 * история, а сирота. Удаление объекта в бакете разрешено политикой только
 * org-админу, а сюда допускается любой кадровик — поэтому сервисный клиент.
 *
 * Граница — путь из СТРОКИ (её колонку file_path правит любой, кому RLS даёт
 * update), поэтому сверяем его с папкой именно сотрудника строки под
 * локациями своей компании (после переезда файл лежит под старым депо). Сканы
 * Krankenschein и фото сюда не проходят: у них свои действия (ночной аудит
 * 27.09, S3-M4 — редактор автопарка переписывал путь и стирал чужой скан).
 * Возвращает, снят ли файл: строка уже удалена/заменена, и отказ хранилища
 * уходит в журнал, а не ошибкой человеку.
 */
async function removeEmployeeDocFile(
  session: { organization?: { id: string; parent_id?: string | null } | null },
  employeeId: string,
  path: string,
): Promise<boolean> {
  const companyOrgIds = await companyOrgIdsOf(session.organization as { id: string; parent_id?: string | null });
  const res = await removeEmployeeFiles(companyOrgIds, employeeId, "employee-docs", [path]);
  if (res.skipped.length) {
    console.error("[personnel] employee document path outside employee folder, not removed");
    return false;
  }
  if (res.error) {
    console.error("[personnel] employee document file not removed:", res.error);
    return false;
  }
  return true;
}

export async function deleteEmployeeDocument(input: {
  id: string;
  employee_id: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Путь и сотрудник — из удалённой строки (`.select` после delete): так граница
  // файла сверяется ровно с тем, что было в базе в момент удаления.
  const { data: removed, error } = await supabase
    .from("employee_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id, employee_id, file_path");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк — отказ политики. Без проверки в журнал на десять лет уходило
  // «удалено» о строке, которая осталась.
  if (!removed?.length) throw new ActionError("errNoRightsHere");
  const filePath = (removed[0].file_path as string | null) ?? null;
  const fileRemoved = filePath
    ? await removeEmployeeDocFile(session, removed[0].employee_id as string, filePath)
    : null;

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: input.id,
    action: "deleted",
    payload: { employee_id: input.employee_id, removed_file: filePath, file_removed: fileRemoved },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function setOnboardingItem(input: {
  employee_id: string;
  item: string;
  done: boolean;
}): Promise<{ label: string }> {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Пункт должен существовать и быть включённым. Интерфейс это уже
  // показывает, но действие вызывается и напрямую: без проверки сюда пролезал
  // произвольный ключ, который просто раздувал бы jsonb в карточке. Ответственных
  // с 12.09 нет: отмечает любой кадровик. Кому пункт ПОЛОЖЕН, решает колонка (171) —
  // применимость считает `applicableItems`, и отметка по неприменимому пункту в
  // процент не входит и в карточке не видна.
  const { data: item } = await supabase
    .from("onboarding_items")
    .select("is_active")
    .eq("organization_id", orgId)
    .eq("key", input.item)
    .maybeSingle();
  if (!item || !item.is_active) throw new ActionError("onboardingUnknownItem");

  // Один ключ — один UPDATE в базе (204, `set_onboarding_mark`). Раньше здесь было
  // «прочитать jsonb → поменять ключ в JS → записать целиком»: две быстрые галочки
  // подряд (жалоба владельца 28.09) читали одно и то же состояние, и вторая запись
  // стирала первую. Теперь строка блокируется на время UPDATE, и каждая галочка меняет
  // только свой ключ. Значение — кто и когда (12.09).
  const mark = input.done ? newMark(session.userId) : null;
  const { data: ok, error } = await supabase.rpc("set_onboarding_mark", {
    p_org: orgId,
    p_employee: input.employee_id,
    p_key: input.item,
    p_mark: mark,
  });
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — отказ политики или чужой сотрудник.
  if (!ok) throw new ActionError("errNoRightsHere");

  await trackAction(session, "setOnboardingItem", "ok");
  // Без revalidatePath: карточка отвечает на галочку сама (оптимистично, по пункту), а
  // перерисовка всей карточки на каждое нажатие стоила 3–4 секунды и гасила соседние
  // галочки. Список и лента напоминаний динамические — прочитают свежее при переходе.
  // Подпись под галочкой отдаём готовой: имя и дата в поясе фирмы — на сервере.
  const locale = resolveLocale(session.profile?.locale);
  const label = mark
    ? onboardingMarkLabel(mark, {
        author: (session.profile?.full_name as string | undefined) ?? null,
        tz: session.organization!.timezone,
        locale,
        t: (key) => t(locale, key),
      })
    : "";
  return { label };
}

export async function setEmploymentType(input: {
  employee_id: string;
  employment_type: EmploymentType;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("employees")
    .update({ employment_type: input.employment_type })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId);
  if (error) throw new ActionError(explainDbError(error));

  // Employment type feeds PQ-KEP head-counts by category — audit the change.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.employee_id,
    action: "employment_type_changed",
    payload: { employment_type: input.employment_type },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function addSickLeave(input: {
  employee_id: string;
  starts_on: string;
  ends_on?: string | null;
  note?: string;
  /**
   * Скан Krankenschein — НЕобязателен с 186 (решение владельца 26.09): запись
   * заводится сразу, скан прикладывают потом, о пропавшем напоминает лента.
   * Приложенный проходит все проверки 182.
   */
  certificate_path?: string | null;
}) {
  const session = await requireSickLeaveAccess();
  if (!input.starts_on) throw new ActionError("errFieldMissing");
  // Порядок дат проверяем здесь, чтобы отказ пришёл объяснением: в базе тоже
  // стоит `sick_leaves_dates_order`, но его текст человеку не показать.
  if (input.ends_on && input.ends_on < input.starts_on) throw new ActionError("errDatesConflict");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const path = input.certificate_path || null;
  if (path) assertSickNotePath(path, orgId, input.employee_id);
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");
  if (path) {
    // Один скан — одна запись: иначе удаление одной строки стёрло бы файл
    // другой (ревью безопасности 25.09). Свой код, а не «приложи скан» (QA
    // 26.09, R4): чаще всего это повтор после потерянного ответа — больничный
    // уже сохранён, форма обновит страницу. Проверка ДО пересечения периодов:
    // повтор иначе получил бы «на эти дни уже есть больничный» и выбросил скан.
    if (await sickNoteAttachedTo(path)) throw new ActionError("sickCertAlreadyUsed");
  }
  // Второй больничный на те же дни — почти всегда дубль (прогулка 26.09, B1):
  // скан пришёл позже, и больничный завели заново вместо «приложить к
  // существующему». Отказ словами; форма сама показывает записи без скана.
  await assertNoSickOverlap(supabase, orgId, input.employee_id, input.starts_on, input.ends_on ?? null, null);
  // Файл ещё на месте? Ночная уборка снимает сканы без строки старше суток, и
  // форма, открытая со вчера, сохранила бы ссылку в пустоту (QA 26.09, T2).
  if (path) await assertSickNoteExists(path);

  const { data, error } = await supabase
    .from("sick_leaves")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      starts_on: input.starts_on,
      ends_on: input.ends_on ?? null,
      note: input.note ?? "",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));

  if (path) {
    const { error: certError } = await supabase
      .from("sick_leave_certificates")
      .insert({
        organization_id: orgId,
        sick_leave_id: data.id,
        file_path: path,
        kind: "initial",
        created_by: session.userId,
      })
      .select("id");
    if (certError) {
      // Больничный без скана законен, но человек приложил файл и ждёт, что он
      // закреплён. Откатываем запись целиком — повтор начнётся с чистого листа,
      // а не упрётся в «на эти дни уже есть больничный».
      // Служебным ключом через функцию с отметкой «откат» (186): журнал пишет
      // факт с `rollback: true` и без дат — прямое удаление оставляло «удалён»
      // о больничном, которого никто не видел (ночной аудит 27.09, L5).
      const { data: undone, error: undoError } = await createAdminClient().rpc("sick_leaves_delete_quiet", {
        p_org: orgId,
        p_employee: input.employee_id,
        p_ids: [data.id],
        p_reason: "rollback",
      });
      if (undoError || !undone) console.error("[personnel] sick leave rollback failed:", data.id);
      throw new ActionError(explainDbError(certError));
    }
  }

  // Больничный записан (и не откатан из-за скана) — пересчёт пробега планируем сразу: сбой
  // записи в журнал ниже не должен оставить находки о пробеге со старыми днями.
  recomputeKmAfterSick(session, [{ from: input.starts_on, to: input.ends_on ?? null }]);
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: data.id,
    action: "created",
    // Без дат: даты болезни — ст. 9, а журнал читает любой член фирмы (116).
    payload: { employee_id: input.employee_id, with_certificate: Boolean(path) },
  });
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
  revalidatePath("/reminders");
  return { id: data.id as string };
}

/** Путь уже закреплён строкой скана (любой организации — путь уникален глобально)? */
async function sickNoteAttachedTo(path: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("sick_leave_certificates")
    .select("sick_leave_id")
    .eq("file_path", path)
    .limit(1);
  if (error) throw new ActionError(explainDbError(error));
  return (data?.[0]?.sick_leave_id as string | undefined) ?? null;
}

/**
 * Пересечение с другим больничным того же человека. `exceptId` — сама правимая
 * запись. Открытый больничный (без конца) тянется до бесконечности.
 */
async function assertNoSickOverlap(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  employeeId: string,
  startsOn: string,
  endsOn: string | null,
  exceptId: string | null,
) {
  const { data, error } = await supabase
    .from("sick_leaves")
    .select("id")
    .eq("organization_id", orgId)
    .eq("employee_id", employeeId)
    .or(`ends_on.is.null,ends_on.gte.${startsOn}`)
    .lte("starts_on", endsOn ?? "9999-12-31")
    .neq("id", exceptId ?? "00000000-0000-0000-0000-000000000000")
    .limit(1);
  if (error) throw new ActionError(explainDbError(error));
  if (data?.length) throw new ActionError("sickLeaveOverlap");
}

/**
 * Приложить скан к уже заведённому больничному — первичный Krankenschein или
 * продление (Folgebescheinigung). Работает и для записей до 186.
 * Идемпотентно: тот же путь у того же больничного — успех без второй строки.
 */
export async function attachSickNote(input: {
  sick_leave_id: string;
  file_path: string;
  kind: SickCertificateKind;
}) {
  const session = await requireSickLeaveAccess();
  if (input.kind !== "initial" && input.kind !== "follow_up") throw new ActionError("errFieldMissing");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: leave, error: readError } = await supabase
    .from("sick_leaves")
    .select("id, employee_id")
    .eq("id", input.sick_leave_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!leave) throw new ActionError("errNoRightsHere");
  const employeeId = leave.employee_id as string;
  // Префикс сверяем с сотрудником СТРОКИ, а не с тем, что прислал клиент.
  assertSickNotePath(input.file_path, orgId, employeeId);

  const attachedTo = await sickNoteAttachedTo(input.file_path);
  if (attachedTo === leave.id) return { ok: true as const };
  if (attachedTo) throw new ActionError("sickCertAlreadyUsed");
  await assertSickNoteExists(input.file_path);

  const { error } = await supabase
    .from("sick_leave_certificates")
    .insert({
      organization_id: orgId,
      sick_leave_id: leave.id,
      file_path: input.file_path,
      kind: input.kind,
      created_by: session.userId,
    })
    .select("id");
  if (error) {
    // Гонка двух одинаковых запросов: второй упёрся в unique (file_path).
    if (error.code === "23505" && (await sickNoteAttachedTo(input.file_path)) === leave.id) {
      return { ok: true as const };
    }
    throw new ActionError(explainDbError(error));
  }
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: leave.id as string,
    action: "certificate_attached",
    // Без имени файла: оно бывает с диагнозом («AU_Grippe.pdf»).
    payload: { employee_id: employeeId, kind: input.kind },
  });
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/reminders");
  return { ok: true as const };
}

/**
 * Открепить скан: строка и файл уходят вместе (файл без строки — данные о
 * здоровье без цели). Строка удаляется служебным ключом ПОСЛЕ гарда: у таблицы
 * нет delete-политики намеренно (186) — скан мимо действия не стирается.
 */
export async function detachSickNote(input: { certificate_id: string }) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  // Читаем пользовательским клиентом: RLS отдаст строку только hr|scheduling
  // этой организации — это и есть проверка права на конкретный скан.
  const { data: cert, error: readError } = await supabase
    .from("sick_leave_certificates")
    .select("id, file_path, kind, sick_leave_id, sick_leave:sick_leaves!inner(employee_id)")
    .eq("id", input.certificate_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!cert) throw new ActionError("errNoRightsHere");
  const employeeId = (cert.sick_leave as unknown as { employee_id: string }).employee_id;
  const path = cert.file_path as string;
  // Файл после переезда лежит под старым депо — граница: локации компании и
  // папка именно этого сотрудника (иначе ключом стёрли бы чужой документ).
  const companyOrgIds = await companyOrgIdsOf(session.organization as { id: string; parent_id?: string | null });
  if (!isCompanySickNotePath(path, companyOrgIds, employeeId)) throw new ActionError("Forbidden");

  const admin = createAdminClient();
  const { data: removed, error } = await admin
    .from("sick_leave_certificates")
    .delete()
    .eq("id", cert.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!removed?.length) throw new ActionError("errNoRightsHere");
  const { error: rmError } = await admin.storage.from(STORAGE_BUCKETS.documents).remove([path]);
  // Строки уже нет — файл без неё снимет ночная уборка; в журнал — честно.
  if (rmError) console.error("[personnel] detached sick note file not removed:", rmError.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: cert.sick_leave_id as string,
    action: "certificate_detached",
    payload: { employee_id: employeeId, kind: cert.kind, file_removed: !rmError },
  });
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/reminders");
}

/**
 * «Скана не будет» — причина из списка (eAU, оригинал в офисе, не нужен, иное)
 * и необязательное пояснение к «иное». `reason: null` снимает отметку. Гасит
 * напоминание «Krankenschein fehlt»; приложить скан потом всё равно можно.
 */
export async function setSickLeaveNoCertificate(input: {
  id: string;
  employee_id: string;
  reason: SickNoCertificateReason | null;
  note?: string | null;
}) {
  const session = await requireSickLeaveAccess();
  if (input.reason !== null && !isSickNoCertReason(input.reason)) throw new ActionError("errFieldMissing");
  const note = input.reason === "other" ? (input.note ?? "").trim() : "";
  if (note.length > 300) throw new ActionError("sickNoCertNoteTooLong");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const patch =
    input.reason === null
      ? { no_certificate_at: null, no_certificate_by: null, no_certificate_reason: null, no_certificate_note: null }
      : {
          no_certificate_at: new Date().toISOString(),
          no_certificate_by: session.userId,
          no_certificate_reason: input.reason,
          no_certificate_note: note || null,
        };
  const { data, error } = await supabase
    .from("sick_leaves")
    .update(patch)
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: input.reason === null ? "no_certificate_cleared" : "no_certificate_marked",
    // Только код причины: пояснение пишет человек, и оно может оказаться медицинским.
    payload: { employee_id: input.employee_id, reason: input.reason },
  });
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/reminders");
}

/**
 * Правка дат больничного. Без неё промах в дате был неисправим: «Закончить»
 * только проставляет конец сегодняшним числом, а удалить было нечем — при том
 * что база и то и другое разрешает (прогон 11.09, обратимость).
 */
export async function setSickLeaveDates(input: {
  id: string;
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
}) {
  const session = await requireSickLeaveAccess();
  if (!input.starts_on) throw new ActionError("errFieldMissing");
  if (input.ends_on && input.ends_on < input.starts_on) throw new ActionError("errDatesConflict");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  // Сдвинуть даты на соседний больничный — тот же дубль, что и новая запись поверх.
  await assertNoSickOverlap(supabase, orgId, input.employee_id, input.starts_on, input.ends_on, input.id);
  // Прежние даты — для журнала: правка задним числом меняет официальный период
  // нетрудоспособности, и без следа её не отличить от исходной записи (M3).
  const { data: before } = await supabase
    .from("sick_leaves")
    .select("starts_on, ends_on")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const { data, error } = await supabase
    .from("sick_leaves")
    .update({ starts_on: input.starts_on, ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: "dates_changed",
    // Только факт и названия изменённых полей — без самих дат. Даты болезни — данные
    // ст. 9 DSGVO, а журнал читает любой член фирмы (116); так же пишет откат в 186.
    payload: sickDatesChangedPayload(input.employee_id, before, input),
  });
  // И прежние дни (там отсутствия больше нет), и новые.
  recomputeKmAfterSick(session, [
    ...(before ? [{ from: before.starts_on as string, to: (before.ends_on as string | null) ?? null }] : []),
    { from: input.starts_on, to: input.ends_on },
  ]);
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
  revalidatePath("/reminders");
}

/** Удалить больничный, заведённый по ошибке (не тому человеку, не та дата). */
export async function deleteSickLeave(input: { id: string; employee_id: string }) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  // Сканы — до удаления: строки уйдут каскадом вместе с больничным (186).
  const { data: certs, error: certError } = await supabase
    .from("sick_leave_certificates")
    .select("file_path")
    .eq("sick_leave_id", input.id)
    .eq("organization_id", orgId);
  if (certError) throw new ActionError(explainDbError(certError));
  const { data, error } = await supabase
    .from("sick_leaves")
    .delete()
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id, employee_id, starts_on, ends_on");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  recomputeKmAfterSick(session, [{ from: data[0].starts_on as string, to: (data[0].ends_on as string | null) ?? null }]);
  // Сканы уходят вместе со строкой: без неё файл — сирота с данными о здоровье.
  // Путь сверяем с папкой ИМЕННО этого сотрудника под локацией своей компании
  // (после переезда файл лежит под старым депо) — иначе служебным ключом стёрли
  // бы чужой документ. Провал удаления строку не возвращает — только в лог.
  const employeeId = data[0].employee_id as string;
  const paths = (certs ?? []).map((c) => c.file_path as string);
  if (paths.length) {
    const companyOrgIds = await companyOrgIdsOf(session.organization as { id: string; parent_id?: string | null });
    const own = paths.filter((p) => isCompanySickNotePath(p, companyOrgIds, employeeId));
    if (own.length < paths.length) console.error("[personnel] sick note path outside employee folder, not removed");
    if (own.length) {
      const { error: rmError } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).remove(own);
      // Не снятый файл снимет ночная уборка: строки на него больше нет.
      if (rmError) console.error("[personnel] sick note files not removed:", rmError.message);
    }
  }
  // Запись «удалён» в audit_log делает база (триггер sick_leaves_audit_delete,
  // 186) — и для этого действия, и для прямого запроса мимо него. Своей здесь не
  // пишем, иначе удаление попадало бы в журнал дважды.
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
  revalidatePath("/reminders");
}

/**
 * Убрать файл, который человек загрузил в форму и передумал (выбрал другой,
 * закрыл форму): загрузка идёт при выборе, до «Сохранить», и без этого шага
 * скан Krankenschein оставался бы в бакете без строки — хранение данных о
 * здоровье без цели (ревью 25.09). Удаляем ТОЛЬКО файл своей организации из
 * папок сотрудников, на который не ссылается ни одна строка. Тихий отказ —
 * лучше сирота, чем потерянный документ.
 */
export async function discardUploadedEmployeeFile(path: string): Promise<{ ok: boolean }> {
  const session = await getSessionContext();
  if (!hasOrgContext(session) || !canWrite(session)) return { ok: false };
  // «Все локации» — только чтение (08.10): удаление служебным ключом не идёт из
  // общего вида явно, а не только потому, что canEditModule там закрыт.
  if (isPickScope(session)) return { ok: false };
  const orgId = session.organization!.id;
  // Право — то же, что на ЗАГРУЗКУ в эту папку (ночной аудит 27.09, LM6): скан
  // Krankenschein пишут hr|scheduling (не провайдер), документы — hr|fleet, как
  // addEmployeeDocument и увольнение со сканом. Без этого сюда проходил любой
  // вошедший с правом записи в фирме.
  const folder = path.split("/")[1];
  if (folder === "sick-notes") {
    if (session.isPlatformAdmin) return { ok: false };
    if (!canEditModule(session, "hr") && !canEditModule(session, "scheduling")) return { ok: false };
  } else if (folder === "employee-docs") {
    if (!canEditModule(session, "hr") && !canEditModule(session, "fleet")) return { ok: false };
  } else {
    return { ok: false };
  }
  // Только свой префикс: форма загружает под текущую организацию; одно имя в
  // папке сотрудника, без «..» и вложенных папок.
  const employeeId = path.split("/")[2] ?? "";
  if (!isOwnedObjectPath(path, `${orgId}/${folder}/${employeeId}/`)) return { ok: false };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false };
  }
  // Ссылки — ГЛОБАЛЬНО, без фильтра по организации: путь уникален, а строка
  // после переезда человека живёт уже в другой локации (раньше документы
  // проверялись только в текущей, и файл переехавшего мог уйти из-под строки).
  const [{ data: doc, error: docErr }, { data: sick, error: sickErr }] = await Promise.all([
    admin.from("employee_documents").select("id").eq("file_path", path).limit(1),
    admin.from("sick_leave_certificates").select("id").eq("file_path", path).limit(1),
  ]);
  if (docErr || sickErr) return { ok: false };
  if (doc?.length || sick?.length) return { ok: false };
  const { error } = await admin.storage.from(STORAGE_BUCKETS.documents).remove([path]);
  return { ok: !error };
}

export async function endSickLeave(input: {
  id: string;
  employee_id: string;
  /**
   * Без даты — сегодня в поясе ФИРМЫ, в момент нажатия: UTC с полуночи до двух
   * ночи по Берлину даёт вчера, а вчера может оказаться раньше начала
   * больничного. Дату передаёт ассистент; кнопка «Закрыть» — нет.
   */
  ends_on?: string | null;
}) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const endsOn = input.ends_on || todayIn(session.organization!.timezone);

  // Конец раньше начала база отобьёт ограничением `sick_leaves_dates_order` —
  // сырым текстом. Говорим человеку, что именно не так, до запроса.
  const { data: current } = await supabase
    .from("sick_leaves")
    .select("starts_on, ends_on")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (current && endsOn < (current.starts_on as string)) throw new ActionError("errDatesConflict");

  const { data: updated, error } = await supabase
    .from("sick_leaves")
    .update({ ends_on: endsOn })
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  // Closing a sick leave fixes the official return-to-work date — audit it.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: "ended",
    // Без даты окончания: даты болезни — ст. 9, а журнал читает любой член фирмы (116).
    payload: { employee_id: input.employee_id },
  });
  // Дни после нового конца больше не больничные (до прежнего конца или открытого).
  recomputeKmAfterSick(session, [{ from: endsOn, to: (current?.ends_on as string | null | undefined) ?? null }]);
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
  revalidatePath("/reminders");
}

export async function archiveEmployee(input: {
  id: string;
  reason?: string;
  /** Дата увольнения; по умолчанию — сегодняшняя дата архивации. */
  employed_until?: string;
  /** Основание ухода (146); без него — архив без увольнения (откат импорта). */
  termination_type?: TerminationType;
  /** Скан документа об увольнении, уже загруженный в Storage (необязательно). */
  document_path?: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  // Чужой путь отбиваем до архива: иначе человек ушёл бы в архив, а отказ пришёл
  // бы уже после — с полупроведённым увольнением.
  if (input.document_path) assertEmployeeFilePath(input.document_path, orgId, input.id);

  // Ошибку чтения не глотаем: fallback на «сегодня» затёр бы вручную заданную дату.
  const { data: current, error: readError } = await supabase
    .from("employees")
    .select("employed_until")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .single();
  if (readError) throw new ActionError(explainDbError(readError));

  const terminationType = isTerminationType(input.termination_type) ? input.termination_type : null;
  // В поясе фирмы: UTC до двух ночи по Берлину показывает вчера, и в кадровой
  // карточке появлялась дата увольнения задним числом.
  const today = todayIn(session.organization!.timezone);
  // Дата увольнения питает расчёт среднегодовой численности PQ-KEP — фиксируем
  // при архивации, но не затираем уже заполненную вручную дату.
  const employedUntil: string = input.employed_until ?? current?.employed_until ?? today;

  // УВОЛЬНЕНИЕ С БУДУЩЕЙ ДАТОЙ НЕ АРХИВИРУЕТ СЕЙЧАС (решение владельца 20.09).
  // Человек работает до своего последнего дня: он ездит, возит тур и заправляется,
  // поэтому ни `archived_at`, ни освобождение машины, тура и карты здесь не
  // происходят — иначе у работающего отбирают инструмент, а тур остаётся без
  // ответственного. Записываем только решение: основание, дату и скан. В архив
  // человек уйдёт сам, ночью после даты, — `sweepDueDismissals`.
  const scheduled = terminationType !== null && employedUntil > today;

  // МАШИНА — ТОЛЬКО АКТОМ (решение владельца 17.10). Увольнение «сегодня» или
  // задним числом — и архив без основания — не проходят, пока за человеком
  // закреплена машина: её снимает «Возврат машины» в карточке (с показанием,
  // повреждениями и подписью), а не молча архив. Отказ — ДО любой записи.
  // Назначенное увольнение машину не трогает: человек ездит до последнего дня, а
  // ночная задача без возврата его в архив не уведёт (`sweepDueDismissals`).
  // Сервисным клиентом после гарда: кадровик без права на автопарк машин под RLS
  // не видит, и «машин нет» пропустило бы увольнение молча. Не прочитали —
  // тоже отказ: правило, которое не проверилось, не должно считаться выполненным.
  if (!scheduled) {
    const held = await vehiclesHeldBy(createAdminClient(), orgId, input.id);
    if (held.error) {
      console.error("[archiveEmployee] held vehicles read:", held.error);
      throw new ActionError("error");
    }
    if (held.plates.length) throw new ActionError(returnVehicleFirstError(held.plates));
  }

  // Уволенный теряет вход в фирму в день ухода в архив (решение владельца
  // 28.09, 197). Владельца и последнего админа закрыть нельзя — фирма осталась
  // бы без человека, который вернёт доступы, — поэтому отказываем ДО архива, и
  // при назначенной дате тоже: за две недели это можно исправить, а ночная
  // задача в срок уже никого не спросит. Сбой проверки увольнение не держит:
  // вход тогда закрывается ниже, а не закрытый видит админ в напоминаниях.
  //
  // Не-админ вход закрывает не всем (SEC1a, /qa 28.09): админу, держателю
  // «Команды и прав» и человеку из чужих локаций — нет, по тому же правилу цели,
  // что в «Команде и правах» (149). Увольнение при этом проходит, вход остаётся
  // открытым, и админ видит человека в напоминаниях. Для назначенного решение
  // уходит в журнал: ночная задача не знает, кто увольнял, и прочтёт его там.
  let accessHold: DismissalHold | null = null;
  if (terminationType !== null) {
    const access = await checkDismissalAccess(createAdminClient(), input.id);
    const refusal = dismissalAccessRefusal(access, isAdmin(session));
    if (refusal) throw new ActionError(refusal);
    if (access === "will_close") accessHold = await dismissalAccessHold(createAdminClient(), session, input.id);
  }

  // Назначенное увольнение меняет ТОЛЬКО решение — основание и дату. Архивные
  // колонки остаются пустыми, поэтому человек по-прежнему в штате: он попадает в
  // списки, его можно ставить на туры до даты ухода, и отпуск ему считается.
  const patch = scheduled
    ? { termination_type: terminationType, employed_until: employedUntil }
    : {
        archived_at: new Date().toISOString(),
        archived_by: session.userId,
        archive_reason: input.reason ?? null,
        termination_type: terminationType,
        employed_until: employedUntil,
      };

  const { data: archivedRows, error } = await supabase
    .from("employees")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — политика отказала. Освобождение ниже идёт сервисным
  // ключом, поэтому без подтверждённого архива дальше идти нельзя.
  if (!archivedRows?.length) throw new ActionError("errNoRightsHere");

  // Архивный не работает — значит за ним ничего не числится. Тур становится без
  // ответственного и виден в Tourenplanung как незакрытый, карта возвращается
  // (решение владельца 14.09). Машины здесь уже нет — её снял акт возврата, без
  // него до архива не дошли бы (проверка выше, решение 17.10).
  // Сервисным клиентом: право на архив этого человека проверено выше, а машины,
  // туры и карты закрыты политиками fleet/fuel, которых у кадровика может не быть
  // (прогон 14.09b, C). Адресность держит сама функция — см. её шапку.
  // При назначенном увольнении не освобождаем НИЧЕГО: человек работает до своей
  // даты, и снять с него тур сегодня — значит оставить тур без ответственного
  // на две недели вперёд. Тур и карту снимет ночная задача в день архива.
  //
  // Увольнение задним числом (T3, /qa 28.09; решение лида): карта снимается днём
  // ПОСЛЕ последнего рабочего, а не сегодня, — иначе журнал карты приписывал бы
  // уволенному заправки после ухода. Если позже в журнале уже есть записи (правило 195), дата — сегодня, а
  // в записи пометка, почему не день ухода.
  const locale = resolveLocale(session.profile?.locale);
  const releaseOn = terminationType !== null ? releaseOnFor(employedUntil, today) : today;
  const released = scheduled
    ? null
    : await releaseEmployeeHoldings(
        createAdminClient(),
        orgId,
        input.id,
        session.userId,
        today,
        t(locale, "cardReturnedOnArchive"),
        session.organization!.timezone,
        releaseOn < today
          ? {
              releaseOn,
              lateNote: tFormat(locale, "releaseDatedTodayNote", {
                date: formatDate(employedUntil, session.organization!.timezone, locale),
              }),
            }
          : undefined,
      );

  // Вход в фирму — вместе с архивом (увольнение «сегодня»). Назначенное
  // закроет ночная задача в тот же момент, когда уведёт человека в архив.
  // Архив без основания (откат импорта) — не увольнение, вход не трогаем.
  const access: DismissalAccessStatus | null =
    !scheduled && terminationType !== null
      ? accessHold
        ? "held"
        : await closeDismissalAccess(createAdminClient(), input.id, session.userId)
      : null;

  // Скан — после архива: увольнение уже проведено, поэтому ошибку вставки не
  // бросаем, а возвращаем флагом — карточка попросит добавить скан вручную.
  let documentSaved = false;
  let documentId: string | null = null;
  if (input.document_path) {
    const { data: doc, error: docError } = await supabase
      .from("employee_documents")
      .insert(employeeDocumentRow(orgId, input.id, dismissalScanInput(terminationType, employedUntil, input.document_path)))
      .select("id")
      .single();
    documentSaved = !docError && !!doc;
    documentId = doc?.id ?? null;
    if (docError) console.error("archiveEmployee: dismissal scan insert failed", docError.message);
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    // Разные события: «уволен» и «увольнение назначено» — это разные решения, и в
    // журнале они не должны выглядеть одинаково. По дате ухода видно, когда
    // назначенное станет архивом, а ночная задача допишет своё событие.
    action: scheduled ? "dismissal_scheduled" : "archived",
    // Счётчики — только реально изменённые строки; `failed` — что осталось за
    // человеком, чтобы журнал не рапортовал возврат, которого не было.
    payload: {
      reason: input.reason ?? null,
      employed_until: employedUntil,
      // Дата ДО увольнения: у срочника в этом поле стоит конец договора, и отмена
      // назначенного увольнения обязана вернуть его, а не обнулить — иначе
      // среднегодовая численность начнёт считать человека работающим бессрочно.
      employed_until_before: current?.employed_until ?? null,
      termination_type: terminationType,
      ...(released ? { released } : {}),
      ...(access ? { access } : {}),
      // Почему вход не закрыт (правило цели 149) — и для ночной задачи, которая
      // назначенное увольнение доведёт без человека и прочтёт решение отсюда.
      ...(accessHold ? { access_hold: accessHold } : {}),
      ...(input.document_path
        ? { dismissal_document: { path: input.document_path, saved: documentSaved, document_id: documentId } }
        : {}),
    },
  });
  await trackAction(session, "archiveEmployee", "ok");
  revalidatePath("/employees");
  revalidatePath(`/employees/${input.id}`);
  // Архив уже стоит — не бросаем, а возвращаем, что не освободилось: экран
  // должен сказать человеку, что машину или карту надо снять вручную.
  // `scheduled` карточке важнее всего: она НЕ стала архивной, и форма не должна
  // делать вид, что дело закрыто.
  return {
    scheduled,
    notReleased: released?.failed ?? [],
    documentSaved,
    // Вход закрыть требовалось, а он открыт: карточка скажет, где закрыть руками.
    accessNotClosed: access !== null && accessLeftOpen(access),
  };
}

/**
 * Отмена НАЗНАЧЕННОГО увольнения: человек просто остаётся в штате.
 *
 * Отдельное действие, а не «восстановление»: восстанавливать нечего — архива нет,
 * машина, тур и карта и так за человеком. Стирается ровно решение: основание и
 * дата ухода. Без этого кнопки кадровик оказывался в тупике — «Уволить» карточка
 * показывает, пока нет архива, «Восстановить» — только когда архив есть, и
 * назначенное увольнение проваливалось между ними.
 *
 * Скан увольнения остаётся в документах сотрудника: файл загрузил человек, и
 * молча уносить его мы не вправе — он удалит его сам, если тот больше не нужен.
 *
 * Работает, пока человек не в архиве: до даты и в промежуток между прошедшей
 * датой и ночным архивом (T4, /qa 28.09 — карточка показывает «увольнение
 * вступило в силу» и эту же кнопку). После архива обратный путь другой —
 * `restoreEmployee`.
 */
export async function cancelScheduledDismissal(input: { id: string }) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Дата, которая стояла в поле ДО увольнения: у срочника это конец договора, и
  // обнулять его нельзя — расчёт среднегодовой численности сочтёт человека
  // работающим бессрочно, а восстановить будет нечем, кроме памяти кадровика.
  // Событие назначения хранит прежнее значение, поэтому спрашиваем журнал.
  // Служебным ключом после гарда (197): `audit_log` читают только админы, а
  // событие с основанием функция базы отдаёт лишь праву `hr` — отменяет же и
  // автопарк на запись. Промах чтения здесь не безобиден: обнулил бы конец
  // срочного договора. Ищем по всей компании, ключ — id человека: после
  // переезда событие лежит в прежней локации (стыки 28.09, п. 6).
  const scheduled = await latestDismissalScheduled(createAdminClient(), orgId, input.id);
  if (scheduled.error) {
    console.error("[cancelScheduledDismissal] scheduled event read:", scheduled.error);
    throw new ActionError("error");
  }
  const restoredUntil = (scheduled.payload?.employed_until_before as string | null | undefined) ?? null;

  const { data, error } = await supabase
    .from("employees")
    .update({ termination_type: null, employed_until: restoredUntil })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    // Архивного не трогаем: там отмена называется восстановлением и делает другое.
    .is("archived_at", null)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — либо политика отказала, либо человек ушёл в архив
  // этой ночью, пока карточка была открыта. Оба случая человеку объясняет экран.
  if (!data?.length) throw new ActionError("errNoRightsHere");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    action: "dismissal_cancelled",
  });
  await trackAction(session, "cancelScheduledDismissal", "ok");
  revalidatePath("/employees");
  revalidatePath(`/employees/${input.id}`);
}

export async function restoreEmployee(input: { id: string }) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Вход в фирму, закрытый при увольнении (197), восстановление НЕ возвращает:
  // молча выдать доступ обратно нельзя (решение владельца 28.09). Вернуть его —
  // админу в «Команде и правах»; карточка сотрудника это подсказывает.
  // Восстановление = сотрудник снова в штате: очищаем дату увольнения. История
  // сложных случаев (пересечения архивации в отчётном периоде) корректируется
  // вручную через pq_headcount_overrides, а не хранением старой employed_until.
  // Стёртого по ст. 17 DSGVO не возвращаем (ночной аудит 27.09, S2-M5):
  // «Gelöschte Person» снова в штате — это строка без имени в списках и
  // Tourenplanung, а отметка о стирании пропала бы вместе с archive_reason.
  // Фильтр — прямо в UPDATE: ноль строк без ошибки = стёрт или нет права.
  const { data: restored, error } = await supabase
    .from("employees")
    .update({ archived_at: null, archived_by: null, archive_reason: null, employed_until: null, termination_type: null })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .or(`archive_reason.is.null,archive_reason.neq."${DSGVO_DELETED_REASON}"`)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!restored?.length) {
    const { data: row } = await supabase
      .from("employees")
      .select("archive_reason")
      .eq("id", input.id)
      .eq("organization_id", orgId)
      .maybeSingle();
    throw new ActionError(row?.archive_reason === DSGVO_DELETED_REASON ? "errRestoreErased" : "errNoRightsHere");
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    action: "restored",
    payload: {},
  });
  revalidatePath("/employees");
  revalidatePath(`/employees/${input.id}`);
}
