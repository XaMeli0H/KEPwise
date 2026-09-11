"use server";

// История занятости: стажировка → рабочий контракт.
//
// Смысл по словам пользователя: «обязательно сделаем в истории, чтобы мы могли
// загрузить стажировочный контракт 14 дней, полноценный контракт». То есть
// периоды существуют не ради красивой ленты, а ради приложенных к ним
// договоров и ради даты, от которой считается отпуск.
//
// Отпуск считается СО ДНЯ РАБОЧЕГО КОНТРАКТА — правило пользователя, без
// исключений. Стажировка в стаж не идёт.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { explainDbError } from "./explain-error";
import { recordAuditEvent } from "@/lib/audit/log";
import {
  contractBeforeInternship,
  internshipEndFor,
  openPeriodBlocking,
  type EmploymentPeriod,
} from "@/lib/personnel/employment-periods";

async function requireHr() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "hr")) throw new ActionError("Forbidden");
  return session;
}

/**
 * Документ обязан быть нашим. Ссылка `employment_periods.document_id` смотрит
 * на `employee_documents(id)` без пары по организации, поэтому база чужой
 * идентификатор пропустит — проверяем здесь, в единственном месте, где он
 * приходит от человека.
 */
async function assertDocument(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  documentId: string | null | undefined,
) {
  if (!documentId) return;
  const { data } = await supabase
    .from("employee_documents")
    .select("id")
    .eq("id", documentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data) throw new Error("Not found");
}

/** Сотрудник обязан быть нашим: идентификатор приходит из формы. */
async function assertEmployee(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  employeeId: string,
) {
  const { data } = await supabase
    .from("employees")
    .select("id")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data) throw new Error("Not found");
}

/**
 * Периоды человека — для проверок, которые нельзя сделать по одной строке.
 */
async function periodsOf(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  employeeId: string,
): Promise<EmploymentPeriod[]> {
  const { data } = await supabase
    .from("employment_periods")
    .select("id, kind, starts_on, ends_on")
    .eq("employee_id", employeeId)
    .eq("organization_id", orgId);
  return (data ?? []).map((p) => ({
    id: p.id as string,
    kind: p.kind as EmploymentPeriod["kind"],
    starts_on: p.starts_on as string,
    ends_on: (p.ends_on as string | null) ?? null,
  }));
}

export async function addEmploymentPeriod(input: {
  employee_id: string;
  kind: "internship" | "contract";
  starts_on: string;
  ends_on?: string | null;
  note?: string;
  document_id?: string | null;
}) {
  const session = await requireHr();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertEmployee(supabase, orgId, input.employee_id);
  await assertDocument(supabase, orgId, input.document_id);
  if (!input.starts_on) throw new ActionError("employmentNoStart");

  // Второго незакрытого периода быть не должно: человек не может одновременно
  // быть стажёром и контрактником. Иначе метка в списке берётся от одного
  // периода, а отпуск считается от другого — и они спорят друг с другом.
  if (!input.ends_on) {
    const open = openPeriodBlocking(await periodsOf(supabase, orgId, input.employee_id));
    if (open) throw new ActionError("errPeriodAlreadyOpen");
  }

  const { error } = await supabase.from("employment_periods").insert({
    organization_id: orgId,
    employee_id: input.employee_id,
    kind: input.kind,
    starts_on: input.starts_on,
    ends_on: input.ends_on || null,
    note: input.note?.trim().slice(0, 500) ?? "",
    document_id: input.document_id ?? null,
    created_by: session.userId,
  });
  if (error) throw new Error(explainDbError(error));
  await logEmployment(session, input.employee_id, "period_added", {
    kind: input.kind,
    starts_on: input.starts_on,
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

/**
 * Запись в общий журнал. История занятости закрывается и переоформляется
 * через UPDATE, следов в самой строке не остаётся — а вопрос «кто закрыл
 * стажировку задним числом» задают именно тогда, когда спорят о деньгах.
 * Журнал не должен ронять уже применённое действие.
 */
async function logEmployment(
  session: { organization: { id: string } | null; userId: string },
  employeeId: string,
  action: string,
  payload: Record<string, unknown>,
) {
  try {
    await recordAuditEvent({
      organizationId: session.organization!.id,
      actorId: session.userId,
      entityType: "employment_period",
      entityId: employeeId,
      action,
      payload,
    });
  } catch (e) {
    console.error("[employment] audit failed:", e);
  }
}

/**
 * Закрыть период. Это `update ends_on`, а не удаление строки: история только на
 * добавление, и «стажировка закончилась» — такой же факт, как её начало.
 */
export async function endEmploymentPeriod(input: { id: string; ends_on: string }) {
  const session = await requireHr();
  const supabase = await createClient();
  if (!input.ends_on) throw new ActionError("employmentNoEnd");

  // Период, который ещё не начался, закончить нельзя — и сказать об этом надо
  // именно так. «Конец раньше начала» здесь формально верно, но человек не
  // поймёт, что делать: поправить нужно дату НАЧАЛА.
  const { data: current } = await supabase
    .from("employment_periods")
    .select("starts_on")
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .maybeSingle();
  if (current && input.ends_on < (current.starts_on as string)) {
    throw new ActionError("errPeriodNotStarted");
  }

  const { data, error } = await supabase
    .from("employment_periods")
    .update({ ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .select("employee_id")
    .maybeSingle();
  if (error) throw new Error(explainDbError(error));
  if (data) {
    await logEmployment(session, data.employee_id as string, "period_ended", {
      ends_on: input.ends_on,
    });
    revalidatePath(`/employees/${data.employee_id as string}`);
  }
}

/**
 * Правка дат периода.
 *
 * Без неё ошибка ввода была неисправима: удалять периоды нельзя (история только
 * на добавление), а «Закончить» на ещё не начавшемся периоде упирается в
 * проверку «конец не раньше начала». Человек с опечаткой в дате оставался
 * запертым. Правка дат — не нарушение append-only: строка остаётся, меняются
 * её значения, и это записывается в общий журнал.
 */
export async function setEmploymentPeriodDates(input: {
  id: string;
  starts_on: string;
  ends_on: string | null;
}) {
  const session = await requireHr();
  const supabase = await createClient();
  if (!input.starts_on) throw new ActionError("employmentNoStart");
  // Проверяем здесь, а не только в базе: сообщение о причине человеку нужнее
  // технического отказа ограничения.
  if (input.ends_on && input.ends_on < input.starts_on) {
    throw new ActionError("errDatesConflict");
  }

  const { data: owner } = await supabase
    .from("employment_periods")
    .select("employee_id")
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .maybeSingle();
  if (!owner) throw new Error("Not found");
  // Снять дату конца можно только если других открытых периодов нет.
  if (!input.ends_on) {
    const open = openPeriodBlocking(
      await periodsOf(supabase, session.organization!.id, owner.employee_id as string),
      input.id,
    );
    if (open) throw new ActionError("errPeriodAlreadyOpen");
  }

  const { data, error } = await supabase
    .from("employment_periods")
    .update({ starts_on: input.starts_on, ends_on: input.ends_on || null })
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .select("employee_id")
    .maybeSingle();
  if (error) throw new Error(explainDbError(error));
  if (data) {
    await logEmployment(session, data.employee_id as string, "period_dates_changed", {
      starts_on: input.starts_on,
      ends_on: input.ends_on,
    });
    revalidatePath(`/employees/${data.employee_id as string}`);
  }
}

/**
 * Перевод на рабочий контракт: закрыть стажировку и открыть контракт со
 * следующего дня — одним действием, потому что руками это два шага, и второй
 * забывается. Забыть его дорого: без периода-контракта отпуск продолжит
 * считаться от даты приёма, то есть щедрее положенного.
 */
export async function convertToContract(input: {
  employee_id: string;
  internship_id?: string | null;
  internship_ends_on?: string | null;
  contract_starts_on: string;
}) {
  const session = await requireHr();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  await assertEmployee(supabase, orgId, input.employee_id);
  if (!input.contract_starts_on) throw new ActionError("employmentNoStart");

  if (input.internship_id) {
    // Начало стажировки нужно, чтобы не закрыть её раньше, чем она началась:
    // перевод в тот же день — обычное дело, а «день раньше» дал бы период,
    // который кончился до начала, и база отказала бы человеку, сделавшему всё
    // правильно.
    const { data: internship } = await supabase
      .from("employment_periods")
      .select("starts_on")
      // Период именно этого человека: иначе перепутанный идентификатор закроет
      // стажировку соседу, а контракт откроет тому, кого переводят.
      .eq("id", input.internship_id)
      .eq("employee_id", input.employee_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!internship) throw new Error("Not found");
    // Контракт раньше стажировки — не ошибка ввода, которую можно молча
    // подвинуть: человек должен увидеть, что даты противоречат друг другу.
    if (contractBeforeInternship(input.contract_starts_on, internship.starts_on as string)) {
      throw new ActionError("errContractBeforeInternship");
    }

    const ends =
      input.internship_ends_on ||
      internshipEndFor(input.contract_starts_on, internship.starts_on as string);
    const { error } = await supabase
      .from("employment_periods")
      .update({ ends_on: ends })
      .eq("id", input.internship_id)
      .eq("employee_id", input.employee_id)
      .eq("organization_id", orgId);
    if (error) throw new Error(explainDbError(error));
  }

  const { error } = await supabase.from("employment_periods").insert({
    organization_id: orgId,
    employee_id: input.employee_id,
    kind: "contract",
    starts_on: input.contract_starts_on,
    created_by: session.userId,
  });
  if (error) throw new Error(explainDbError(error));
  await logEmployment(session, input.employee_id, "converted_to_contract", {
    contract_starts_on: input.contract_starts_on,
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

/**
 * Удалить период.
 *
 * История у нас append-only, и удаление выглядит нарушением правила — но
 * правило защищает ФАКТЫ, а строка, заведённая по ошибке, фактом не является.
 * Без удаления карточка застревала: галочка «начать со стажировки» заводит
 * период сама, человек добавляет рядом правильный — и лишний остаётся навсегда,
 * показывая две стажировки подряд.
 *
 * Сам факт удаления не теряется: строка целиком уходит в общий журнал, включая
 * даты и приложенный договор. То есть исчезает запись, а не след.
 */
export async function deleteEmploymentPeriod(input: { id: string }) {
  const session = await requireHr();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: row } = await supabase
    .from("employment_periods")
    .select("employee_id, kind, starts_on, ends_on, document_id")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!row) throw new Error("Not found");

  // `.select()` здесь обязателен: без него отказ политики выглядит как успех —
  // ошибки нет, просто ноль строк. Тогда в журнал ушло бы «период удалён» по
  // строке, которая осталась на месте, а человек увидел бы, что ничего не
  // произошло, и без объяснения.
  const { data: removed, error } = await supabase
    .from("employment_periods")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(explainDbError(error));
  if (!removed?.length) throw new ActionError("errNoRightsHere");

  await logEmployment(session, row.employee_id as string, "period_deleted", {
    kind: row.kind,
    starts_on: row.starts_on,
    ends_on: row.ends_on,
    document_id: row.document_id,
  });
  revalidatePath(`/employees/${row.employee_id as string}`);
}

/** Приложить договор к периоду — из уже загруженных документов сотрудника. */
export async function setPeriodDocument(input: { id: string; document_id: string | null }) {
  const session = await requireHr();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  await assertDocument(supabase, orgId, input.document_id);

  const { data, error } = await supabase
    .from("employment_periods")
    .update({ document_id: input.document_id })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("employee_id")
    .maybeSingle();
  if (error) throw new Error(explainDbError(error));
  if (data) revalidatePath(`/employees/${data.employee_id as string}`);
}
