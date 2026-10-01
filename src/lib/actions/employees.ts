"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { createClient } from "@/lib/supabase/server";
import { checkPersonalIdsPatch, parsePersonalIds, type PersonalIds } from "@/lib/personnel/ids";
import { parseFormNumber, roundHalfDay, vacationYearPatch } from "@/lib/personnel/card-form";
import { normalizePersonnelFields, readPersonnelFields, type PersonnelFields } from "@/lib/personnel/personnel-fields";
import { anchorForShown, balanceEditable, baseYearOf, startYearOf } from "@/lib/scheduling/vacation-ledger";
import { loadVacationLedgers } from "@/lib/scheduling/vacation-ledger-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { normalizeLicenceCountry, parseLicenceCategories } from "@/lib/personnel/licence";
import { canEditModule, getSessionContext, hasOrgContext, type OrgSessionContext } from "@/lib/auth/session";
import { JOB_ROLES, type EmploymentType, type JobRole } from "@/types/database";
import { parseNumber } from "@/lib/import/values";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveFederalState } from "@/lib/scheduling/holidays";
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

/** Только адрес из полей анкеты — то, что есть в форме «Добавить сотрудника». */
function pickAddress(f: PersonnelFields) {
  return {
    address_street: f.address_street,
    address_postal_code: f.address_postal_code,
    address_city: f.address_city,
  };
}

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

type VacationYearWrite = ReturnType<typeof vacationYearPatch>;
type VacationYearBefore = {
  balance_days: number | null;
  balance_as_of: string | null;
  carryover_override: number | null;
} | null;

/**
 * Якорь или ручной перенос в строку года `employee_vacation_years` + событие в
 * журнале со старым и новым значением (спек 01.10, «Хранение»). Пишем только
 * свои колонки: upsert PostgREST обновляет переданные поля, снимок права и
 * legacy-поправка строки остаются как были.
 */
async function writeVacationYear(
  session: OrgSessionContext,
  employeeId: string,
  year: number,
  write: VacationYearWrite,
  before: VacationYearBefore,
) {
  let fields: Record<string, unknown>;
  let action: string;
  let beforeValue: unknown;
  let afterValue: unknown;
  if (write.anchor) {
    fields = write.anchor;
    action = "vacation_anchor_set";
    beforeValue =
      before?.balance_days != null
        ? { balance_days: Number(before.balance_days), balance_as_of: before.balance_as_of }
        : null;
    afterValue = write.anchor;
  } else if (write.carryover_override !== undefined) {
    beforeValue = before?.carryover_override == null ? null : Number(before.carryover_override);
    // «Berechnung übernehmen» там, где ручного переноса и не было, — строку не заводим.
    if (write.carryover_override === null && beforeValue === null) return;
    fields = { carryover_override: write.carryover_override };
    action = "vacation_carry_set";
    afterValue = write.carryover_override;
  } else {
    return;
  }
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("employee_vacation_years")
    .upsert(
      { organization_id: orgId, employee_id: employeeId, year, ...fields, updated_by: session.userId },
      { onConflict: "employee_id,year" },
    )
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — политика отказала: «Сохранено» было бы враньём.
  if (!data?.length) throw new ActionError("errNoRightsHere");
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: employeeId,
    action,
    payload: { employee_id: employeeId, year, before: beforeValue, after: afterValue },
  });
}

/**
 * Снимок права прошлых лет (спек 01.10): перенос пересчитывается вживую, и
 * смена `vacation_days_per_year` иначе переписала бы прошлые годы задним
 * числом (26→28 в марте прибавило бы +2 к переносу из прошлого года). Годам
 * цепочки startYear…year−1 без своего права записываем СТАРОЕ значение;
 * годы, где право уже снято, не трогаем.
 */
async function snapshotEntitlement(
  session: OrgSessionContext,
  employeeId: string,
  oldEntitlement: number,
  startYear: number,
  year: number,
) {
  if (startYear > year - 1) return;
  const orgId = session.organization.id;
  const supabase = await createClient();
  // Годы одного сотрудника — десятки строк, не больше.
  const { data: existing, error: readError } = await supabase
    .from("employee_vacation_years")
    .select("year, entitlement_days")
    .eq("organization_id", orgId)
    .eq("employee_id", employeeId)
    .gte("year", startYear)
    .lte("year", year - 1)
    .order("year")
    .limit(500);
  if (readError) throw new ActionError(explainDbError(readError));
  const taken = new Set(
    ((existing ?? []) as { year: number; entitlement_days: number | null }[])
      .filter((r) => r.entitlement_days != null)
      .map((r) => r.year),
  );
  const years: number[] = [];
  for (let y = startYear; y <= year - 1; y++) if (!taken.has(y)) years.push(y);
  if (!years.length) return;
  // Строки одинаковой формы — пакетная вставка не подставит NULL вместо умолчаний.
  const { data, error } = await supabase
    .from("employee_vacation_years")
    .upsert(
      years.map((y) => ({
        organization_id: orgId,
        employee_id: employeeId,
        year: y,
        entitlement_days: oldEntitlement,
        updated_by: session.userId,
      })),
      { onConflict: "employee_id,year", ignoreDuplicates: false },
    )
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if ((data?.length ?? 0) !== years.length) throw new ActionError("errNoRightsHere");
  await Promise.all(
    years.map((y) =>
      recordAuditEvent({
        organizationId: orgId,
        actorId: session.userId,
        entityType: "employee",
        entityId: employeeId,
        action: "vacation_entitlement_snapshot",
        payload: { employee_id: employeeId, year: y, before: null, after: oldEntitlement },
      }),
    ),
  );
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
  /** Сотрудник заведён, но остаток отпуска не записался — сказать, где вписать. */
  warning?: "vacationBalanceNotSaved";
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
  // Сегодня — по поясу фирмы: в новогоднюю ночь UTC ещё в прошлом году.
  const today = todayIn(session.organization!.timezone);
  const orgYear = Number(today.slice(0, 4));
  // «Осталось сегодня» при заведении — якорь года (спек 01.10). Отпусков у
  // нового сотрудника ещё нет, поэтому якорь равен вписанному. Договор с
  // будущего года или практика без договора — вписывать нечего (как в карточке).
  const balanceInput = parseFormNumber(balanceRaw);
  const baseYear = baseYearOf({
    employed_since: employedSince || null,
    internship_started_on: internshipStartedOn || null,
  });
  const newAnchor =
    balanceInput != null && balanceEditable(baseYear, orgYear)
      ? anchorForShown(roundHalfDay(balanceInput), [], today, {
          week: session.company?.vacation_week ?? session.organization!.vacation_week,
        })
      : null;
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
  const { data: created, error } = await supabase.from("employees").insert({
    organization_id: session.organization!.id,
    full_name: fullName,
    first_name: firstName,
    last_name: lastName,
    phone: String(formData.get("phone") ?? "").trim(),
    // Адрес тремя полями (215); старую колонку `address` код больше не пишет.
    // Остальные поля анкеты заводят потом в карточке — форма приёма короткая.
    ...pickAddress(readPersonnelFields((n) => String(formData.get(n) ?? ""))),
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
    ...personalIds.values,
  }).select("id").single();
  if (error || !created) {
    return { error: error?.code === "23505" ? "codeTaken" : "addFailed" };
  }
  revalidatePath("/employees");
  revalidatePath("/fleet");
  if (newAnchor) {
    // Сотрудник уже заведён: отказ здесь не повод говорить «не добавлен» —
    // повтор дал бы «табельный занят». И не повод для экрана ошибки: форма
    // живёт в useActionState, исключение увело бы на границу ошибок. Говорим
    // строкой под формой, где вписать остаток.
    try {
      await writeVacationYear(session, created.id as string, orgYear, { anchor: newAnchor }, null);
    } catch (err) {
      console.error("addEmployee: vacation balance", err);
      return { ok: true, warning: "vacationBalanceNotSaved" };
    }
  }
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
  /**
   * Поля анкеты (215): адрес тремя полями, Geburtsname/-ort, пол,
   * гражданство, часы, Probezeit, вторая работа. Приводятся здесь же
   * (normalizePersonnelFields) — действие зовут и мимо формы.
   * Schwerbehinderung сюда не входит: своё действие и право только hr.
   */
  personnel?: Partial<Record<keyof PersonnelFields, unknown>>;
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
  // Остаток и перенос отпуска сюда больше не приходят: они живут в
  // employee_vacation_years (214) и пишутся из saveEmployeeCard.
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
  if (input.personnel !== undefined) Object.assign(patch, normalizePersonnelFields(input.personnel));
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
  // Маршрут и километры вне тура — числа ожидаемого пробега аудита топлива (§ 5.7,
  // решение 44). Прежние значения читаем ДО записи: карточку сохраняют по десять раз на
  // дню, а пересчёт находок перебирает выписку половины — гонять его из-за правки
  // телефона нельзя. Сравнение идёт по патчу, а не по входу: в базу уезжает уже
  // приведённое значение (чужой `route_type` становится «не задан»).
  const touchesRoute = input.route_type !== undefined || input.extra_km !== undefined;
  // Право отпуска — тоже по прежнему значению: смена его требует снимка прошлых лет.
  const touchesEntitlement = input.vacation_days_per_year !== undefined;
  let before: {
    route_type: string | null;
    extra_km: number | null;
    vacation_days_per_year: number | null;
    created_at: string;
  } | null = null;
  if (touchesRoute || touchesEntitlement) {
    const { data, error: beforeError } = await supabase
      .from("employees")
      .select("route_type, extra_km, vacation_days_per_year, created_at")
      .eq("id", input.employee_id)
      .eq("organization_id", session.organization!.id)
      .maybeSingle();
    // Без прежнего права снимок прошлых лет не сделать — молча сдвинутый
    // перенос хуже отказа.
    if (beforeError && touchesEntitlement) throw new ActionError(explainDbError(beforeError));
    before = data ?? null;
  }
  // Снимок — ДО смены права: если запись карточки потом откажет, в прошлых
  // годах останется их же прежнее право, расчёт не сдвинется.
  if (
    touchesEntitlement &&
    before?.vacation_days_per_year != null &&
    patch.vacation_days_per_year !== before.vacation_days_per_year
  ) {
    const tz = session.organization!.timezone;
    await snapshotEntitlement(
      session,
      input.employee_id,
      Number(before.vacation_days_per_year),
      startYearOf(before.created_at, tz),
      Number(todayIn(tz).slice(0, 4)),
    );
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
 * Остаток и перенос отпуска (214) считаются здесь, от свежих строк базы, и
 * пишутся только если человек их изменил (vacationYearPatch).
 */
export async function saveEmployeeCard(employeeId: string, formData: FormData) {
  const session = await requireEmployeeAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const tz = session.organization!.timezone;
  const today = todayIn(tz);
  const year = Number(today.slice(0, 4));

  // Браузер не пускает форму с кривым номером (PersonalIdsFields), но запрос
  // можно и подделать — проверяем ещё раз, отказ доезжает кодом.
  const personalIds = parsePersonalIds(formData);
  if (!personalIds.valid) throw new ActionError("personalIdsInvalid");

  const read = (name: string) => String(formData.get(name) ?? "").trim();
  const { data: current, error: readError } = await supabase
    .from("employees")
    .select("employed_until, job_role, created_at")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new ActionError(explainDbError(readError));
  if (!current) throw new ActionError("errNoRightsHere");

  const vacationRaw = read("vacation_days_per_year");
  const entitlement = vacationRaw ? parseFormNumber(vacationRaw) : null;
  const employedSince = read("employed_since") || null;
  const internshipStartedOn = read("internship_started_on") || null;
  const prorated = formData.get("vacation_prorated") !== null;

  // Гроссбух — с датами и правом ИЗ ФОРМЫ (договор перенесли на будущий год —
  // остаток вписывать некуда), отпуска и строки лет — свежие из базы.
  let ledgers;
  try {
    ledgers = await loadVacationLedgers(
      supabase,
      {
        id: orgId,
        timezone: tz,
        vacation_week: session.company?.vacation_week ?? session.organization!.vacation_week,
        federal_state: resolveFederalState(session.organization, session.company),
      },
      [
        {
          id: employeeId,
          created_at: current.created_at as string,
          vacation_days_per_year: entitlement == null ? null : Math.round(entitlement),
          vacation_prorated: prorated,
          employed_since: employedSince,
          internship_started_on: internshipStartedOn,
          // Дату увольнения форма не присылает — берём ту, что в записи.
          employed_until: (current.employed_until as string | null) ?? null,
        },
      ],
    );
  } catch {
    throw new ActionError("errSaveFailed");
  }
  const ledger = ledgers.get(employeeId)!;
  const yearWrite = vacationYearPatch({
    // Что показывали в полях на момент открытия формы. Не меняли — ничего не
    // пишем: иначе любое сохранение карточки «замораживало» бы расчёт.
    balanceRaw: read("vacation_balance"),
    balanceShownRaw: read("vacation_balance_shown"),
    carryRaw: read("vacation_carry"),
    carryShownRaw: read("vacation_carry_shown"),
    carryReset: read("vacation_carry_reset") === "1",
    ledger,
    year,
    today,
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
    personnel: readPersonnelFields(read),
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
  });
  // После карточки: её гард и запись прошли — права на строку года те же.
  const beforeRow = ledger.rows.find((r) => r.year === year) ?? null;
  await writeVacationYear(session, employeeId, year, yearWrite, beforeRow);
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
