// Снимок права отпуска прошлых лет (спек 01.10, Resturlaub). Общий для карточки
// (setEmployeeDetails) и импорта: перенос считается вживую, и смена
// `vacation_days_per_year` без снимка переписала бы прошлые годы задним числом
// (26→28 в марте прибавило бы +2 к переносу из прошлого года). Импорт из файла
// меняет то же поле — без общего снимка возврат выгрузки с новым правом молча
// сдвигал бы перенос, хотя карточка этого не делает.
//
// Модуль НЕ "use server": экспорт из файла действий стал бы действием, которое
// браузер может позвать с любыми аргументами.
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/i18n/datetime";
import { startYearOf } from "@/lib/scheduling/vacation-ledger";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

/** Кто и в какой организации меняет право. */
export type SnapshotActor = { orgId: string; userId: string; timezone: string };

/**
 * Нужен ли снимок и какой: старое право непустое и действительно меняется.
 * Годы — от года заведения сотрудника до прошлого включительно.
 */
export function entitlementSnapshotPlan(
  before: { vacation_days_per_year: number | null; created_at: string } | null,
  next: number | null | undefined,
  timezone: string,
  today: string,
): { oldEntitlement: number; startYear: number; year: number } | null {
  if (next === undefined || before?.vacation_days_per_year == null) return null;
  const old = Number(before.vacation_days_per_year);
  if (next === old) return null;
  return { oldEntitlement: old, startYear: startYearOf(before.created_at, timezone), year: Number(today.slice(0, 4)) };
}

/** Годы цепочки startYear…year−1 без своего права — им пишется старое право. */
export function yearsToSnapshot(startYear: number, year: number, taken: ReadonlySet<number>): number[] {
  const years: number[] = [];
  for (let y = startYear; y <= year - 1; y++) if (!taken.has(y)) years.push(y);
  return years;
}

/**
 * Годам цепочки startYear…year−1 без своего права записываем СТАРОЕ значение;
 * годы, где право уже снято, не трогаем. Кидает ActionError — без снимка право
 * менять нельзя: молча сдвинутый перенос хуже отказа.
 */
export async function snapshotEntitlement(
  supabase: Db,
  actor: Pick<SnapshotActor, "orgId" | "userId">,
  employeeId: string,
  oldEntitlement: number,
  startYear: number,
  year: number,
): Promise<void> {
  if (startYear > year - 1) return;
  const { orgId, userId } = actor;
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
  const years = yearsToSnapshot(startYear, year, taken);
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
        updated_by: userId,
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
        actorId: userId,
        entityType: "employee",
        entityId: employeeId,
        action: "vacation_entitlement_snapshot",
        payload: { employee_id: employeeId, year: y, before: null, after: oldEntitlement },
      }),
    ),
  );
}

/**
 * Для записи мимо карточки (импорт): прочитать прежнее право и, если оно
 * меняется, снять прошлые годы — ДО записи нового значения. Если запись потом
 * откажет, в прошлых годах останется их же прежнее право, расчёт не сдвинется.
 */
export async function snapshotEntitlementBeforeChange(
  supabase: Db,
  actor: SnapshotActor,
  employeeId: string,
  next: number | null | undefined,
): Promise<void> {
  if (next === undefined) return;
  const { data, error } = await supabase
    .from("employees")
    .select("vacation_days_per_year, created_at")
    .eq("id", employeeId)
    .eq("organization_id", actor.orgId)
    .maybeSingle();
  if (error) throw new ActionError(explainDbError(error));
  const plan = entitlementSnapshotPlan(data ?? null, next, actor.timezone, todayIn(actor.timezone));
  if (!plan) return;
  await snapshotEntitlement(supabase, actor, employeeId, plan.oldEntitlement, plan.startYear, plan.year);
}
