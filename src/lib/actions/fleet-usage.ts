"use server";

// Отметка дня на листе «Использование машин» (миграция 217): E / W / S или «авто»
// (`code = null` — снять ручную отметку). Журнал только дописывается: новая строка
// перекрывает прежнюю, ничего не правится и не удаляется.
//
// Право — «изменять» автопарк ИЛИ планирование туров (с биллингом). Строка пишется
// в АКТИВНУЮ организацию — там гард и RLS проверили право; машина может быть из
// любой локации области листа (из головной компании — вся фирма, решение 1).
// Триггер 217 сверяет, что машина той же компании, и что день не дальше месяца.
import { ActionError } from "@/lib/actions/action-error";
import { getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayIn } from "@/lib/i18n/datetime";
import { addDays } from "@/lib/tourenplanung/week";
import { canEditUsage } from "@/lib/fleet-usage/load-server";
import type { UsageCode } from "@/lib/fleet-usage/grid";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODES = new Set<UsageCode>(["E", "W", "S"]);

export async function setVehicleDayMark(input: { vehicleId: string; day: string; code: UsageCode | null }): Promise<{ ok: true }> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("forbidden");
  if (!canEditUsage(session)) throw refuseEdit(session, "forbidden");

  const vehicleId = typeof input?.vehicleId === "string" ? input.vehicleId : "";
  const day = typeof input?.day === "string" ? input.day : "";
  const code = input?.code === null ? null : CODES.has(input?.code as UsageCode) ? (input.code as UsageCode) : undefined;
  if (!vehicleId || !DATE_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || code === undefined) {
    throw new ActionError("error");
  }
  const org = session.organization;
  const today = todayIn(org.timezone);
  if (day > addDays(today, 31)) throw new ActionError("errUsageDayTooFar");

  // Машина — в области листа: депо отмечает только свои, головная компания — всю фирму.
  const admin = createAdminClient();
  const { data: vehicle } = await admin.from("vehicles").select("id, organization_id").eq("id", vehicleId).maybeSingle();
  if (!vehicle) throw new ActionError("notFound");
  const companyId = session.company?.id ?? org.parent_id ?? org.id;
  if (vehicle.organization_id !== org.id) {
    if (org.id !== companyId) throw new ActionError("notFound");
    const { data: scope } = await admin.rpc("company_org_ids", { p_company: companyId });
    if (!((scope ?? []) as string[]).includes(vehicle.organization_id as string)) throw new ActionError("notFound");
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vehicle_day_marks")
    .insert({ organization_id: org.id, vehicle_id: vehicleId, day, code, created_by: session.userId })
    .select("id")
    .single();
  if (error) {
    if (error.message?.includes("day_too_far")) throw new ActionError("errUsageDayTooFar");
    if (error.code === "42501") throw new ActionError("forbidden");
    console.error("[fleet-usage mark]", error.message);
    throw new ActionError("error");
  }
  // Ноль строк без ошибки — политика не пустила (тихий отказ RLS).
  if (!data) throw new ActionError("forbidden");
  // Без revalidatePath намеренно: экран уже применил отметку у себя (applyMark), а
  // перерисовка страницы заново спросила бы KEPgeo за весь месяц (спек, решение 8).
  // Страница динамическая — следующий заход прочитает журнал заново.
  return { ok: true };
}
