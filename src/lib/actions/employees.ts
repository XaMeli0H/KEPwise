"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { parsePersonalIds, pickPersonalIds, type PersonalIds } from "@/lib/personnel/ids";
import { normalizeLicenceCountry, parseLicenceCategories } from "@/lib/personnel/licence";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { JOB_ROLES, type EmploymentType, type JobRole } from "@/types/database";
import { adjustmentForBalance } from "@/lib/scheduling/vacation";
import { parseNumber } from "@/lib/import/values";
import { todayIn } from "@/lib/i18n/datetime";

/** Отпуск считается целыми днями — колонка integer. */
const roundOrNull = (n: number | null) => (n == null ? null : Math.round(n));

async function requireEmployeeAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    throw new ActionError("Unauthorized");
  }
  const canAccess =
    canEditModule(session, "fleet") ||
    canEditModule(session, "hr");
  if (!canAccess) throw new ActionError("Forbidden");
  return session;
}

export async function createEmployee(input: {
  full_name: string;
  employee_code?: string;
  is_driver?: boolean;
  job_role?: JobRole;
}) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();

  // is_driver производный: его выставит триггер по job_role. Старые вызовы
  // передают только флаг — переводим его в должность.
  const jobRole: JobRole = input.job_role ?? (input.is_driver === false ? "office" : "driver");

  const { error } = await supabase.from("employees").insert({
    organization_id: session.organization!.id,
    full_name: input.full_name,
    employee_code: input.employee_code ?? null,
    job_role: jobRole,
  });

  if (error) throw new Error(error.message);
  revalidatePath("/employees");
  revalidatePath("/fleet");
}

// Form action for useActionState: returns an error key instead of throwing, so a
// duplicate employee_code shows a friendly message instead of a 500.
export type AddEmployeeState = {
  error?: "codeTaken" | "addFailed" | "personalIdsInvalid";
  ok?: boolean;
};

export async function addEmployeeFormAction(
  _prev: AddEmployeeState,
  formData: FormData,
): Promise<AddEmployeeState> {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const code = String(formData.get("employee_code") ?? "").trim();
  const firstName = String(formData.get("first_name") ?? "").trim();
  const lastName = String(formData.get("last_name") ?? "").trim();
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const birth = String(formData.get("birth_date") ?? "").trim();
  const employedSince = String(formData.get("employed_since") ?? "").trim();
  const vacationRaw = String(formData.get("vacation_days_per_year") ?? "").trim();
  const balanceRaw = String(formData.get("vacation_balance") ?? "").trim();
  const prorated = formData.get("vacation_prorated") !== null;
  const jobRole = String(formData.get("job_role") ?? "driver") as JobRole;
  if (!fullName) return { error: "addFailed" };
  // Кадровые номера проверяем и на сервере: браузерная проверка снимается
  // отключённым JS или подделанным запросом.
  const personalIds = parsePersonalIds(formData);
  if (!personalIds.valid) return { error: "personalIdsInvalid" };
  const { data: created, error } = await supabase.from("employees").insert({
    organization_id: session.organization!.id,
    full_name: fullName,
    first_name: firstName,
    last_name: lastName,
    phone: String(formData.get("phone") ?? "").trim(),
    address: String(formData.get("address") ?? "").trim(),
    employee_code: code || null,
    job_role: JOB_ROLES.includes(jobRole) ? jobRole : "driver",
    birth_date: birth || null,
    employed_since: employedSince || null,
    notes: String(formData.get("notes") ?? "").trim(),
    vacation_days_per_year: vacationRaw ? roundOrNull(parseNumber(vacationRaw)) : null,
    vacation_prorated: prorated,
    // Отпусков у нового сотрудника ещё нет, поэтому поправка = введённый
    // остаток минус то, что начислено на сегодня.
    vacation_days_adjustment: parseNumber(balanceRaw) != null
      ? Math.round(
          adjustmentForBalance(
            parseNumber(balanceRaw)!,
            vacationRaw ? roundOrNull(parseNumber(vacationRaw)) : null,
            [],
            // Год — по поясу фирмы: в новогоднюю ночь UTC ещё в прошлом году, и
            // поправка считалась против него.
            Number(todayIn(session.organization!.timezone).slice(0, 4)),
            { employedSince: employedSince || null, prorated },
          ),
        )
      : 0,
    ...personalIds.values,
  }).select("id").maybeSingle();
  if (error) {
    return { error: error.code === "23505" ? "codeTaken" : "addFailed" };
  }

  // Стажировка заводится по умолчанию: так берут почти всех, и без периода
  // отпуск начал бы считаться от первого дня практики — щедрее положенного.
  // Галочку можно снять и завести человека сразу на контракт.
  //
  // Право проверяем отдельно: сотрудника заводит и автопарк, а периоды по RLS
  // пишет только кадровик. Без этой проверки запись молча отбивалась бы
  // политикой, ошибка уходила в никуда, а отпуск у человека считался бы от
  // даты приёма — то есть щедрее положенного, ровно та ошибка, ради которой
  // периоды и заводились.
  if (created?.id && canEditModule(session, "hr")) {
    const kind = formData.get("start_internship") !== null ? "internship" : "contract";
    const { error: periodError } = await supabase.from("employment_periods").insert({
      organization_id: session.organization!.id,
      employee_id: created.id as string,
      kind,
      // Дата в часовом поясе фирмы, а не в UTC: до двух часов ночи по Берлину
      // UTC показывает вчера, и стажировка заводилась вчерашним числом.
      starts_on: employedSince || todayIn(session.organization!.timezone),
      created_by: session.userId,
    });
    // Наверх не поднимаем: сотрудник уже заведён, и возврат формы с ошибкой
    // заставил бы завести его вторым нажатием дважды. Но в лог — обязательно:
    // молча потерянный период проявится только через год, в расчёте отпуска.
    if (periodError) console.error("[addEmployee] period insert failed:", periodError.message);
  }

  revalidatePath("/employees");
  revalidatePath("/fleet");
  return { ok: true };
}

// Edit basic info / birth date / notes / annual vacation entitlement on an
// existing employee. full_name is rebuilt from first+last when those are provided.
export async function setEmployeeDetails(input: {
  employee_id: string;
  employment_type?: EmploymentType;
  first_name?: string;
  last_name?: string;
  phone?: string;
  address?: string;
  birth_date?: string | null;
  employed_since?: string | null;
  employed_until?: string | null;
  notes?: string;
  /**
   * Кадровые номера одним блоком — уже нормализованные и проверенные
   * parsePersonalIds на границе с формой.
   */
  personal_ids?: PersonalIds;
  /** FLEX-водитель («универсальный»): ездит по разным турам со своей машиной. */
  is_flex?: boolean;
  job_role?: JobRole;
  /** Категории прав. Приходят как есть — чистим здесь, см. ниже. */
  licence_categories?: string[];
  licence_country?: string | null;
  /** Число детей; null — «не указано» (это не то же самое, что ноль). */
  children_count?: number | null;
  vacation_days_per_year?: number | null;
  vacation_prorated?: boolean;
  /**
   * Готовая поправка остатка, уже посчитанная из введённого остатка
   * (adjustmentForBalance). Форма спрашивает остаток, а не дельту.
   */
  vacation_days_adjustment?: number;
}) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.employment_type !== undefined) patch.employment_type = input.employment_type;
  if (input.first_name !== undefined) patch.first_name = input.first_name;
  if (input.last_name !== undefined) patch.last_name = input.last_name;
  if (input.first_name !== undefined || input.last_name !== undefined) {
    const full = [input.first_name ?? "", input.last_name ?? ""].filter(Boolean).join(" ").trim();
    if (full) patch.full_name = full;
  }
  if (input.phone !== undefined) patch.phone = input.phone;
  if (input.address !== undefined) patch.address = input.address;
  if (input.birth_date !== undefined) patch.birth_date = input.birth_date || null;
  if (input.employed_since !== undefined) patch.employed_since = input.employed_since || null;
  if (input.employed_until !== undefined) patch.employed_until = input.employed_until || null;
  if (input.notes !== undefined) patch.notes = input.notes;
  // Белый список, а не расплющивание объекта: действие зовут и мимо формы, а
  // через `personal_ids` иначе записывалась бы любая колонка — включая user_id,
  // который в «Команде и правах» закрыт админским гардом с 2FA.
  if (input.personal_ids !== undefined) Object.assign(patch, pickPersonalIds(input.personal_ids));
  if (input.is_flex !== undefined) patch.is_flex = input.is_flex;
  if (input.job_role !== undefined && JOB_ROLES.includes(input.job_role)) {
    patch.job_role = input.job_role;
  }
  // Действие зовут и мимо формы, поэтому категории прогоняем через разбор:
  // в базу попадают только известные категории, в каноническом порядке и без
  // повторов. Ограничение в схеме (employees_licence_categories_known) — второй
  // слой, а не единственный.
  if (input.licence_categories !== undefined) {
    patch.licence_categories = parseLicenceCategories(input.licence_categories.join(","));
  }
  if (input.licence_country !== undefined) {
    const code = normalizeLicenceCountry(input.licence_country ?? "");
    // Одна буква или мусор — это «не указано», а не повод уронить сохранение
    // всей карточки: страна выдачи поле необязательное.
    patch.licence_country = code.length === 2 ? code : null;
  }
  if (input.children_count !== undefined) {
    const n = input.children_count;
    patch.children_count =
      n == null || !Number.isFinite(n) ? null : Math.min(20, Math.max(0, Math.round(n)));
  }
  if (input.vacation_days_per_year !== undefined)
    patch.vacation_days_per_year = input.vacation_days_per_year;
  if (input.vacation_prorated !== undefined) patch.vacation_prorated = input.vacation_prorated;
  if (input.vacation_days_adjustment !== undefined)
    patch.vacation_days_adjustment = input.vacation_days_adjustment;
  const { error } = await supabase
    .from("employees")
    .update(patch)
    .eq("id", input.employee_id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/employees");
}

export async function updateEmployee(
  id: string,
  input: { full_name: string; employee_code?: string; is_active: boolean },
) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();

  const { error } = await supabase
    .from("employees")
    .update({
      full_name: input.full_name,
      employee_code: input.employee_code ?? null,
      is_active: input.is_active,
    })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);

  if (error) throw new Error(error.message);
  revalidatePath("/employees");
}
