// src/lib/actions/personnel.ts
"use server";
import { explainDbError } from "./explain-error";

import { revalidatePath } from "next/cache";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { newMark } from "@/lib/personnel/onboarding-marks";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/i18n/datetime";
import { assertOwned } from "./ownership";
import { trackAction } from "@/lib/activity/track-server";
import type { DocumentType, EmploymentType, TerminationType } from "@/types/database";
import { isTerminationType } from "@/lib/personnel/termination";
import { releaseEmployeeHoldings } from "@/lib/personnel/release-server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { dismissalScanInput, employeeDocumentRow, type EmployeeDocumentInput } from "@/lib/personnel/document-row";
import { dismissalMode } from "@/lib/personnel/dismissal-schedule";
import type { ReleaseFailure } from "@/lib/personnel/release-server";

async function requirePersonnelAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "hr") ||
    canEditModule(session, "fleet");
  if (!canAccess) throw new ActionError("Forbidden");
  return session;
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
  if (!canAccess) throw new ActionError("Forbidden");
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
    .select("id");
  if (error) throw new Error(error.message);
  if (!updated?.length) throw new ActionError("errNoRightsHere");
  if (previousPath && previousPath !== input.file_path) {
    await removeEmployeeFile(previousPath, orgId);
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "employee_document",
      entityId: input.id,
      action: "file_replaced",
      payload: { employee_id: input.employee_id, removed_file: previousPath, file_path: input.file_path },
    });
  }
  revalidatePath(`/employees/${input.employee_id}`);
}

/**
 * Файл уходит вместе со строкой (как у документов машины): без строки его не
 * найдёт ни карточка, ни выгрузка, ни удаление по ст. 17 DSGVO — это не
 * история, а сирота. Удаление объекта в бакете разрешено политикой только
 * org-админу, а сюда допускается любой кадровик — поэтому сервисный клиент.
 */
async function removeEmployeeFile(path: string, orgId: string) {
  // Сервисный ключ не знает организаций — границу держим здесь: только свой
  // префикс документов сотрудников, никаких фото, подписей и чужих папок.
  if (!path.startsWith(`${orgId}/employee-docs/`)) throw new ActionError("Forbidden");
  const admin = createAdminClient();
  const { error } = await admin.storage.from(STORAGE_BUCKETS.documents).remove([path]);
  if (error) throw new Error(error.message);
}

export async function deleteEmployeeDocument(input: {
  id: string;
  employee_id: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: existing } = await supabase
    .from("employee_documents")
    .select("file_path")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const { data: removed, error } = await supabase
    .from("employee_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  // Ноль строк — отказ политики. Без проверки в журнал на десять лет уходило
  // «удалено» о строке, которая осталась.
  if (!removed?.length) throw new ActionError("errNoRightsHere");
  const filePath = (existing?.file_path as string | null) ?? null;
  if (filePath) await removeEmployeeFile(filePath, orgId);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: input.id,
    action: "deleted",
    payload: { employee_id: input.employee_id, removed_file: filePath },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function setOnboardingItem(input: {
  employee_id: string;
  item: string;
  done: boolean;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Пункт должен существовать и быть включённым. Интерфейс это уже
  // показывает, но действие вызывается и напрямую: без проверки сюда пролезал
  // произвольный ключ, который просто раздувал бы jsonb в карточке. Должностей
  // и ответственных с 12.09 нет: пункт положен каждому, отмечает любой кадровик.
  const [{ data: item }, { data: employee, error: readError }] = await Promise.all([
    supabase
      .from("onboarding_items")
      .select("is_active")
      .eq("organization_id", orgId)
      .eq("key", input.item)
      .maybeSingle(),
    supabase
      .from("employees")
      .select("onboarding")
      .eq("id", input.employee_id)
      .eq("organization_id", orgId)
      .single<{ onboarding: Record<string, unknown> }>(),
  ]);
  if (!item || !item.is_active) throw new ActionError("onboardingUnknownItem");
  if (readError) throw new Error(readError.message);

  // Read-modify-write on the onboarding jsonb. Two concurrent toggles on the
  // same employee can lose one update — acceptable for a few office users; if it
  // ever matters, move to a jsonb_set RPC.
  //
  // Значение — кто и когда (12.09): в карточке под галочкой видно автора и
  // дату; старые значения (дата строкой, true) читаются как раньше.
  const onboarding: Record<string, unknown> = { ...(employee.onboarding ?? {}) };
  if (input.done) {
    onboarding[input.item] = newMark(session.userId);
  } else {
    delete onboarding[input.item];
  }

  const { error } = await supabase
    .from("employees")
    .update({ onboarding })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await trackAction(session, "setOnboardingItem", "ok");
  revalidatePath(`/employees/${input.employee_id}`);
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
  if (error) throw new Error(error.message);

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
}) {
  const session = await requireSickLeaveAccess();
  // Порядок дат проверяем здесь, чтобы отказ пришёл объяснением: в базе тоже
  // стоит `sick_leaves_dates_order`, но его текст человеку не показать.
  if (input.ends_on && input.ends_on < input.starts_on) throw new ActionError("errDatesConflict");
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertOwned(supabase, "employees", input.employee_id, orgId, "employee_not_found");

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
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: data.id,
    action: "created",
    payload: { employee_id: input.employee_id, starts_on: input.starts_on },
  });
  revalidatePath(`/employees/${input.employee_id}`);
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
  const { data, error } = await supabase
    .from("sick_leaves")
    .update({ starts_on: input.starts_on, ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
}

/** Удалить больничный, заведённый по ошибке (не тому человеку, не та дата). */
export async function deleteSickLeave(input: { id: string; employee_id: string }) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data, error } = await supabase
    .from("sick_leaves")
    .delete()
    .eq("id", input.id)
    .eq("employee_id", input.employee_id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("errNoRightsHere");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: "deleted",
    payload: { employee_id: input.employee_id },
  });
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/scheduling");
}

export async function endSickLeave(input: {
  id: string;
  employee_id: string;
  ends_on: string;
}) {
  const session = await requireSickLeaveAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Конец раньше начала база отобьёт ограничением `sick_leaves_dates_order` —
  // сырым текстом. Говорим человеку, что именно не так, до запроса.
  const { data: current } = await supabase
    .from("sick_leaves")
    .select("starts_on")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (current && input.ends_on < (current.starts_on as string)) throw new ActionError("errDatesConflict");

  const { data: updated, error } = await supabase
    .from("sick_leaves")
    .update({ ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!updated?.length) throw new ActionError("errNoRightsHere");

  // Closing a sick leave fixes the official return-to-work date — audit it.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: input.id,
    action: "ended",
    payload: { employee_id: input.employee_id, ends_on: input.ends_on },
  });
  revalidatePath(`/employees/${input.employee_id}`);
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
  // Дата увольнения питает расчёт среднегодовой численности PQ-KEP — фиксируем
  // при архивации, но не затираем уже заполненную вручную дату.
  const employedUntil: string =
    input.employed_until ??
    current?.employed_until ??
    // В поясе фирмы: UTC до двух ночи по Берлину показывает вчера, и в
    // кадровой карточке появлялась дата увольнения задним числом.
    todayIn(session.organization!.timezone);

  // Увольнение «через две недели»: пока день не настал, человек работает —
  // остаётся в списке, в расчётах и при своей машине. Архив поставит ночной
  // проход в назначенный день (`sweepScheduledDismissals`).
  const scheduled =
    dismissalMode(employedUntil, todayIn(session.organization!.timezone)) === "scheduled";

  const { data: archivedRows, error } = await supabase
    .from("employees")
    .update({
      // При отложенном увольнении дату архива не ставим, но АВТОРА решения
      // записываем сразу: ночной проход укажет его в журнале передач, когда
      // будет снимать машину и карту — журнал не принимает строку без человека.
      archived_by: session.userId,
      ...(scheduled ? {} : { archived_at: new Date().toISOString() }),
      archive_reason: input.reason ?? null,
      termination_type: terminationType,
      employed_until: employedUntil,
    })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — политика отказала. Освобождение ниже идёт сервисным
  // ключом, поэтому без подтверждённого архива дальше идти нельзя.
  if (!archivedRows?.length) throw new ActionError("errNoRightsHere");

  // Архивный не работает — значит за ним ничего не числится. Машина уходит в
  // свободные, тур становится без ответственного и виден в Tourenplanung как
  // незакрытый (решение владельца 14.09, находка прогона того же дня).
  // Сервисным клиентом: право на архив этого человека проверено выше, а машины,
  // туры и карты закрыты политиками fleet/fuel, которых у кадровика может не быть
  // (прогон 14.09b, C). Адресность держит сама функция — см. её шапку.
  // При отложенном увольнении имущество НЕ снимаем: человеку ещё ездить, и
  // забрать у него машину за две недели до ухода значит остановить работу.
  const released = scheduled
    ? { vehicles: 0, tours: 0, cards: 0, failed: [] as ReleaseFailure[] }
    : await releaseEmployeeHoldings(
        createAdminClient(),
        orgId,
        input.id,
        session.userId,
        todayIn(session.organization!.timezone),
        t(resolveLocale(session.profile?.locale), "cardReturnedOnArchive"),
      );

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
    // Разные события: «уволен сегодня» и «уволен с будущей даты» — это разные
    // факты, и в журнале их путать нельзя.
    action: scheduled ? "dismissal_scheduled" : "archived",
    // Счётчики — только реально изменённые строки; `failed` — что осталось за
    // человеком, чтобы журнал не рапортовал возврат, которого не было.
    payload: {
      reason: input.reason ?? null,
      released,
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
  return { notReleased: released.failed, documentSaved };
}

export async function restoreEmployee(input: { id: string }) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Восстановление = сотрудник снова в штате: очищаем дату увольнения. История
  // сложных случаев (пересечения архивации в отчётном периоде) корректируется
  // вручную через pq_headcount_overrides, а не хранением старой employed_until.
  const { error } = await supabase
    .from("employees")
    .update({ archived_at: null, archived_by: null, archive_reason: null, employed_until: null, termination_type: null })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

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
