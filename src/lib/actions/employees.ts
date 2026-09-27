"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { createClient } from "@/lib/supabase/server";
import { checkPersonalIdsPatch, parsePersonalIds, type PersonalIds } from "@/lib/personnel/ids";
import { parseFormNumber, vacationAdjustmentPatch } from "@/lib/personnel/card-form";
import { vacationBase } from "@/lib/personnel/internship";
import { readAll } from "@/lib/supabase/paged";
import type { VacationLeaveLite } from "@/lib/scheduling/vacation";
import { normalizeLicenceCountry, parseLicenceCategories } from "@/lib/personnel/licence";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { JOB_ROLES, type EmploymentType, type JobRole } from "@/types/database";
import { adjustmentForBalance } from "@/lib/scheduling/vacation";
import { parseNumber } from "@/lib/import/values";
import { todayIn } from "@/lib/i18n/datetime";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import { trackAction } from "@/lib/activity/track-server";
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";

/** Отпуск считается целыми днями — колонка integer. */
const roundOrNull = (n: number | null) => (n == null ? null : Math.round(n));

/**
 * Маршрут водителя (159): круг через депо или дорога сразу домой. Список
 * закрытый — в базе стоит check, поэтому чужое значение здесь превращаем в
 * «не задано», а не отдаём в запрос: иначе вся карточка не сохранится с сырым
 * текстом ограничения.
 */
const ROUTE_TYPES = ["via_depot", "direct_home"] as const;
export type RouteType = (typeof ROUTE_TYPES)[number];
const routeTypeOrNull = (v: unknown): RouteType | null =>
  ROUTE_TYPES.includes(v as RouteType) ? (v as RouteType) : null;

/**
 * Километры вне тура: 0..500 (ограничение той же миграции). Ноль — законное
 * значение («сверх тура не езжу»), пусто — «ещё не заполнили»: разные вещи, и
 * по первому считается ожидаемый пробег.
 */
const extraKmOrNull = (n: number | null | undefined): number | null =>
  n == null || !Number.isFinite(n) ? null : Math.min(500, Math.max(0, Math.round(n)));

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

  if (error) throw new ActionError(explainDbError(error));
  await trackAction(session, "createEmployee", "ok");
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
  // Начало практики: в стаж и отпуск не идёт (12.09). Пусто — практики не было.
  const internshipStartedOn = String(formData.get("internship_started_on") ?? "").trim();
  const vacationRaw = String(formData.get("vacation_days_per_year") ?? "").trim();
  const balanceRaw = String(formData.get("vacation_balance") ?? "").trim();
  const prorated = formData.get("vacation_prorated") !== null;
  // Год — по поясу фирмы: в новогоднюю ночь UTC ещё в прошлом году, и
  // поправка считалась против него.
  const orgYear = Number(todayIn(session.organization!.timezone).slice(0, 4));
  // Отпусков у нового сотрудника ещё нет, поэтому поправка = введённый
  // остаток минус то, что начислено на сегодня.
  const newAdjustment = parseNumber(balanceRaw) != null
    ? Math.round(
        adjustmentForBalance(
          parseNumber(balanceRaw)!,
          vacationRaw ? roundOrNull(parseNumber(vacationRaw)) : null,
          [],
          orgYear,
          // Практика без контракта — начисление 0 (contractSince: null), как в карточке.
          {
            week: session.company?.vacation_week ?? session.organization!.vacation_week,
            holidays: holidaysBetween(orgYear, orgYear, resolveFederalState(session.organization, session.company)),
            employedSince: employedSince || null,
            prorated,
            contractSince: employedSince || (internshipStartedOn ? null : undefined),
          },
        ),
      )
    : 0;
  const jobRole = String(formData.get("job_role") ?? "driver") as JobRole;
  // Маршрут заводят сразу или позже — оба поля необязательные. Пустое поле
  // километров это «не заполнили», а «0» — ноль километров вне тура.
  const routeType = routeTypeOrNull(String(formData.get("route_type") ?? "").trim());
  const extraKmRaw = String(formData.get("extra_km") ?? "").trim();
  if (!fullName) return { error: "addFailed" };
  // Кадровые номера проверяем и на сервере: браузерная проверка снимается
  // отключённым JS или подделанным запросом.
  const personalIds = parsePersonalIds(formData);
  if (!personalIds.valid) return { error: "personalIdsInvalid" };
  const { error } = await supabase.from("employees").insert({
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
    internship_started_on: internshipStartedOn || null,
    notes: String(formData.get("notes") ?? "").trim(),
    vacation_days_per_year: vacationRaw ? roundOrNull(parseNumber(vacationRaw)) : null,
    route_type: routeType,
    extra_km: extraKmRaw ? extraKmOrNull(parseNumber(extraKmRaw)) : null,
    vacation_prorated: prorated,
    vacation_days_adjustment: newAdjustment,
    // Поправка — только на этот год (129): в январе она не переезжает.
    vacation_adjustment_year: newAdjustment === 0 ? null : orgYear,
    ...personalIds.values,
  });
  if (error) {
    return { error: error.code === "23505" ? "codeTaken" : "addFailed" };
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
  /** Контактная почта (178) — не почта входа. */
  email?: string;
  address?: string;
  birth_date?: string | null;
  employed_since?: string | null;
  internship_started_on?: string | null;
  employed_until?: string | null;
  notes?: string;
  /**
   * Кадровые номера одним блоком — уже нормализованные и проверенные
   * parsePersonalIds на границе с формой.
   */
  personal_ids?: PersonalIds;
  /** FLEX-водитель («универсальный»): ездит по разным турам со своей машиной. */
  is_flex?: boolean;
  /** Маршрут водителя (159): через депо или сразу домой; null — не задан. */
  route_type?: RouteType | null;
  /** Километры вне тура (дом↔депо). Ноль — значение, null — «не заполнено». */
  extra_km?: number | null;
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
  /** Год поправки (129); null — поправки нет. */
  vacation_adjustment_year?: number | null;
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
  if (input.email !== undefined) patch.email = input.email;
  if (input.address !== undefined) patch.address = input.address;
  if (input.birth_date !== undefined) patch.birth_date = input.birth_date || null;
  if (input.employed_since !== undefined) patch.employed_since = input.employed_since || null;
  if (input.internship_started_on !== undefined) patch.internship_started_on = input.internship_started_on || null;
  if (input.employed_until !== undefined) patch.employed_until = input.employed_until || null;
  if (input.notes !== undefined) patch.notes = input.notes;
  // Белый список, а не расплющивание объекта: действие зовут и мимо формы, а
  // через `personal_ids` иначе записывалась бы любая колонка — включая user_id,
  // который в «Команде и правах» закрыт админским гардом с 2FA.
  // И проверяем здесь же: действие зовут и мимо формы, а браузерная проверка
  // снимается подделанным запросом (ночной аудит 27.09, L12).
  if (input.personal_ids !== undefined) {
    const ids = checkPersonalIdsPatch(input.personal_ids);
    if (!ids.valid) throw new ActionError("personalIdsInvalid");
    Object.assign(patch, ids.values);
  }
  if (input.is_flex !== undefined) patch.is_flex = input.is_flex;
  // Действие зовут и мимо формы: значение вне списка — «не задано», а не отказ
  // всей карточке; километры приводим к разрешённому диапазону тем же образом,
  // что и число детей.
  if (input.route_type !== undefined) patch.route_type = routeTypeOrNull(input.route_type);
  if (input.extra_km !== undefined) patch.extra_km = extraKmOrNull(input.extra_km);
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
  if (input.vacation_adjustment_year !== undefined)
    patch.vacation_adjustment_year = input.vacation_adjustment_year;
  // Маршрут и километры вне тура — числа ожидаемого пробега аудита топлива (§ 5.7,
  // решение 44). Прежние значения читаем ДО записи: карточку сохраняют по десять раз на
  // дню, а пересчёт находок перебирает выписку половины — гонять его из-за правки
  // телефона нельзя. Сравнение идёт по патчу, а не по входу: в базу уезжает уже
  // приведённое значение (чужой `route_type` становится «не задан»).
  const touchesRoute = input.route_type !== undefined || input.extra_km !== undefined;
  let before: { route_type: string | null; extra_km: number | null } | null = null;
  if (touchesRoute) {
    const { data } = await supabase
      .from("employees")
      .select("route_type, extra_km")
      .eq("id", input.employee_id)
      .eq("organization_id", session.organization!.id)
      .maybeSingle();
    before = data ?? null;
  }
  const { data: saved, error } = await supabase
    .from("employees")
    .update(patch)
    .eq("id", input.employee_id)
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — политика отказала или человек переехал в другую
  // локацию, пока форма была открыта: «Сохранено» здесь было бы враньём.
  if (!saved?.length) throw new ActionError("errNoRightsHere");
  if (
    before &&
    ((patch.route_type !== undefined && patch.route_type !== before.route_type) ||
      (patch.extra_km !== undefined && patch.extra_km !== before.extra_km))
  ) {
    // Служебным ключом и ПОСЛЕ гарда: карточка открыта правам `fleet` и `hr`, а `fuel` у
    // кадровика может не быть вовсе — его сессией пересчёт обновил бы ноль строк без
    // единой ошибки. Половины — текущая и предыдущая: дальше K не считается (решение 45).
    const tz = session.organization!.timezone;
    await recomputeFindingsQuietly(session.organization!.id, tz, "employees: route", {
      halves: currentAndPreviousHalves(todayIn(tz)),
    });
  }
  revalidatePath(`/employees/${input.employee_id}`);
  revalidatePath("/employees");
}

/**
 * Форма «Редактировать сотрудника» (карточка). До 27.09 жила server action'ом
 * внутри страницы: там ошибки кидались `new Error` и терялись в прод-сборке, а
 * пустое поле остатка обнуляло поправку отпуска при любом сохранении (S1-H1).
 * Теперь остаток пересчитывается здесь, от свежих строк базы, и только если
 * человек его изменил (vacationAdjustmentPatch).
 */
export async function saveEmployeeCard(employeeId: string, formData: FormData) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const tz = session.organization!.timezone;
  const year = Number(todayIn(tz).slice(0, 4));

  // Браузер не пускает форму с кривым номером (PersonalIdsFields), но запрос
  // можно и подделать — проверяем ещё раз, отказ доезжает кодом.
  const personalIds = parsePersonalIds(formData);
  if (!personalIds.valid) throw new ActionError("personalIdsInvalid");

  const read = (name: string) => String(formData.get(name) ?? "").trim();
  const [{ data: current, error: readError }, leaves] = await Promise.all([
    supabase
      .from("employees")
      .select("employed_until, job_role")
      .eq("id", employeeId)
      .eq("organization_id", orgId)
      .maybeSingle(),
    readAll<VacationLeaveLite>((from, to) =>
      supabase
        .from("leaves")
        .select("leave_type, status, starts_on, ends_on")
        .eq("organization_id", orgId)
        .eq("employee_id", employeeId)
        .order("starts_on")
        .order("id")
        .range(from, to),
    ),
  ]);
  if (readError) throw new ActionError(explainDbError(readError));
  if (!current) throw new ActionError("errNoRightsHere");
  if (leaves.error) throw new ActionError("errSaveFailed");

  const vacationRaw = read("vacation_days_per_year");
  const entitlement = vacationRaw ? parseFormNumber(vacationRaw) : null;
  const employedSince = read("employed_since") || null;
  const internshipStartedOn = read("internship_started_on") || null;
  const prorated = formData.get("vacation_prorated") !== null;
  const adjustmentPatch = vacationAdjustmentPatch({
    balanceRaw: read("vacation_balance"),
    // Что показывали в поле на момент открытия формы. Не менял — поправку не
    // трогаем: иначе предзаполненный «0» стажёра при появлении контракта
    // превращался в отрицательную поправку.
    shownRaw: read("vacation_balance_shown"),
    entitlement,
    leaves: leaves.data,
    year,
    opts: {
      week: session.company?.vacation_week ?? session.organization!.vacation_week,
      holidays: holidaysBetween(year - 1, year + 1, resolveFederalState(session.organization, session.company)),
      // Дату увольнения форма не присылает — берём ту, что в записи.
      employedUntil: (current.employed_until as string | null) ?? null,
      employedSince,
      contractSince: vacationBase({ employed_since: employedSince, internship_started_on: internshipStartedOn }),
      prorated,
    },
  });
  const childrenRaw = read("children_count");
  // Пустое поле километров — «не заполнили», «0» — ноль километров вне тура.
  const extraKmRaw = read("extra_km");
  await setEmployeeDetails({
    employee_id: employeeId,
    employment_type: read("employment_type") as EmploymentType,
    first_name: read("first_name"),
    last_name: read("last_name"),
    phone: read("phone"),
    email: read("email"),
    address: read("address"),
    birth_date: read("birth_date") || null,
    employed_since: employedSince,
    internship_started_on: internshipStartedOn,
    notes: read("notes"),
    is_flex: formData.get("is_flex") === "on",
    route_type: routeTypeOrNull(read("route_type")),
    extra_km: extraKmRaw ? (parseFormNumber(extraKmRaw) ?? null) : null,
    personal_ids: personalIds.values,
    job_role: (read("job_role") || current.job_role) as JobRole,
    // Пустое поле — «не указано», а не ноль детей.
    children_count: childrenRaw ? (parseFormNumber(childrenRaw) ?? null) : null,
    vacation_days_per_year: entitlement == null ? null : Math.round(entitlement),
    vacation_prorated: prorated,
    ...adjustmentPatch,
  });
  // Правка — отдельный экран, и «Сохранить» его закрывает.
  redirect(`/employees/${employeeId}`);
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

  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/employees");
}
