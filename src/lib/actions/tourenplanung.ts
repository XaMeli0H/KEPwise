// src/lib/actions/tourenplanung.ts — записи недельного плана туров (135).
//
// Две операции: поставить человека на тур на дни (или стажёра «едет с») и
// убрать. Запись по дням: диапазон Чт–Сб = три строки; отмена — removed_at,
// строка остаётся историей. Гард — право «изменять» модуля scheduling, как
// у отпусков; read-only подписки закрывает запись через canEditModule.
"use server";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { assertOwned } from "./ownership";
import { isGone, notStarted } from "@/lib/tourenplanung/board";
import { halvesForDates, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import type { TourPlanKind } from "@/types/database";

const MAX_DAYS = 7;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function requirePlanEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "scheduling")) throw refuseEdit(session);
  return session;
}

function cleanDates(dates: string[]): string[] {
  const out = [...new Set(dates.filter((d) => ISO.test(d)))].sort();
  if (!out.length || out.length > MAX_DAYS) throw new ActionError("error");
  return out;
}

/**
 * Запись плана меняет, кто вёл тур в эти дни, а значит и ожидаемый пробег машины
 * (§ 5.7, решение 44). Пересчёт — служебным ключом ПОСЛЕ гарда: этот файл открыт праву
 * `scheduling`, а `fuel` у диспетчера может не быть вовсе, и его сессией пересчёт
 * обновил бы ноль строк без единой ошибки. Область — половины затронутых дат, не вся
 * история: «выстрелил и забыл», провал догонит следующий проход по тем же половинам.
 */
async function recomputePlanDays(
  session: Awaited<ReturnType<typeof requirePlanEdit>>,
  dates: string[],
): Promise<void> {
  await recomputeFindingsQuietly(
    session.organization!.id,
    session.organization!.timezone,
    "tourenplanung",
    { halves: halvesForDates(dates) },
  );
}

/**
 * Поставить человека: на тур (`replacement` — у тура есть Stammfahrer,
 * `flex` — нет) или стажёром к водителю (`intern`, tour_id не нужен).
 * Уже стоящие в эти дни строки не дублируются: уникальный индекс живых строк
 * отдаёт конфликт, и мы его пропускаем — повторное нажатие не ошибка.
 */
export async function setPlanEntries(input: {
  kind: TourPlanKind;
  tourId: string | null;
  employeeId: string;
  withEmployeeId?: string | null;
  dates: string[];
}) {
  const session = await requirePlanEdit();
  const orgId = session.organization!.id;
  const asked = cleanDates(input.dates);
  const supabase = await createClient();
  await assertOwned(supabase, "employees", input.employeeId, orgId);

  // Дни, когда человек в фирме не работает, отсекает СЕРВЕР, а не только экран.
  // До отложенного увольнения это было невозможно: кнопка «Уволить» убирала
  // человека в архив мгновенно. Теперь он две недели остаётся активным, и прямой
  // вызов поставил бы его на туры после последнего рабочего дня — плана, которого
  // никто не поедет. Правило берём у доски, чтобы экран и сервер не разошлись.
  const { data: emp } = await supabase
    .from("employees")
    .select("employed_since, internship_started_on, employed_until, archived_at")
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .single();
  const asBoardEmployee = {
    id: input.employeeId,
    full_name: "",
    is_driver: true,
    is_flex: false,
    employed_since: emp?.employed_since ?? null,
    internship_started_on: emp?.internship_started_on ?? null,
    employed_until: emp?.employed_until ?? null,
    archived_at: emp?.archived_at ?? null,
  };
  // Лишние дни ОТБРАСЫВАЕМ, а не роняем весь вызов: диапазон «до конца недели»
  // законно захватывает день ухода, и человека надо поставить на те дни, когда он
  // ещё работает. А вот если не осталось ни одного — это ошибка, и человек должен
  // её увидеть, иначе нажатие «Поставить» молча не сделает ничего.
  const tz = session.organization!.timezone;
  const dates = asked.filter((d) => !isGone(asBoardEmployee, d, tz) && !notStarted(asBoardEmployee, d));
  if (!dates.length) throw new ActionError("errNotWorkingThen");
  if (input.kind === "intern") {
    if (!input.withEmployeeId || input.withEmployeeId === input.employeeId) throw new ActionError("error");
    await assertOwned(supabase, "employees", input.withEmployeeId, orgId);
  } else {
    if (!input.tourId) throw new ActionError("error");
    await assertOwned(supabase, "tours", input.tourId, orgId);
  }
  const rows = dates.map((plan_date) => ({
    organization_id: orgId,
    plan_date,
    tour_id: input.kind === "intern" ? null : input.tourId,
    employee_id: input.employeeId,
    kind: input.kind,
    with_employee_id: input.kind === "intern" ? input.withEmployeeId : null,
    created_by: session.userId,
  }));
  // Стажёр в день — с одним человеком: старую «едет с» снимаем, ставим новую.
  if (input.kind === "intern") {
    await supabase
      .from("tour_plan_entries")
      .update({ removed_at: new Date().toISOString(), removed_by: session.userId })
      .eq("organization_id", orgId)
      .eq("employee_id", input.employeeId)
      .eq("kind", "intern")
      .is("removed_at", null)
      .in("plan_date", dates);
  }
  // По одной строке: пакетная вставка падает целиком на первом дубле, а
  // повторное нажатие на уже стоящий день — не ошибка.
  for (const row of rows) {
    const { error } = await supabase.from("tour_plan_entries").insert(row);
    if (error && error.code !== "23505") throw new ActionError(explainDbError(error));
  }
  await recomputePlanDays(session, dates);
  revalidatePath("/tourenplanung");
}

/** «Очистить»: снять всех поставленных на тур за дни — день возвращается Stammfahrer. */
export async function clearPlanEntries(input: { tourId: string; dates: string[] }) {
  const session = await requirePlanEdit();
  const orgId = session.organization!.id;
  const dates = cleanDates(input.dates);
  const supabase = await createClient();
  await assertOwned(supabase, "tours", input.tourId, orgId);
  const { data, error } = await supabase
    .from("tour_plan_entries")
    .update({ removed_at: new Date().toISOString(), removed_by: session.userId })
    .eq("organization_id", orgId)
    .eq("tour_id", input.tourId)
    .neq("kind", "intern")
    .is("removed_at", null)
    .in("plan_date", dates)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("notFound");
  await recomputePlanDays(session, dates);
  revalidatePath("/tourenplanung");
}

/** Убрать человека с тура (или стажёра от водителя) на дни. */
export async function removePlanEntries(input: {
  kind: TourPlanKind;
  tourId: string | null;
  employeeId: string;
  dates: string[];
}) {
  const session = await requirePlanEdit();
  const orgId = session.organization!.id;
  const dates = cleanDates(input.dates);
  const supabase = await createClient();
  let q = supabase
    .from("tour_plan_entries")
    .update({ removed_at: new Date().toISOString(), removed_by: session.userId })
    .eq("organization_id", orgId)
    .eq("employee_id", input.employeeId)
    .eq("kind", input.kind)
    .is("removed_at", null)
    .in("plan_date", dates);
  if (input.kind !== "intern") {
    if (!input.tourId) throw new ActionError("error");
    q = q.eq("tour_id", input.tourId);
  }
  const { data, error } = await q.select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк — уже убрано или политика отказала; для человека это одно и то же: показать актуальное.
  if (!data?.length) throw new ActionError("notFound");
  await recomputePlanDays(session, dates);
  revalidatePath("/tourenplanung");
}
