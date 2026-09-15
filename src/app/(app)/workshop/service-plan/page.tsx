// src/app/(app)/workshop/service-plan/page.tsx — регламент обслуживания (143).
//
// Справочник: заводится один раз на модель, дальше живёт сам. Поэтому он здесь,
// в «Мастерской», а не отдельной кнопкой внизу.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { ServicePlanBoard } from "@/components/workshop/service-plan-board";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { VehicleLite } from "@/lib/workshop/service-plan";

type PlanVehicle = VehicleLite & { fleet_number: string };

export default async function ServicePlanPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "maintenance") && !isAdmin(session)) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const companyId = session.company?.id ?? session.organization.id;
  const orgIds = session.depots.map((d) => d.id);

  // Волной, не ступенями: три независимых запроса (правило AGENTS.md).
  const [{ data: items }, { data: vehicles }, { data: points }] = await Promise.all([
    readAll<ServicePlanItem>((from, to) =>
      supabase
        .from("service_plan_items")
        .select("*")
        .eq("company_id", companyId)
        .order("make")
        .range(from, to),
    ),
    readAll<PlanVehicle>((from, to) =>
      supabase
        .from("vehicles")
        .select("id, fleet_number, make, model, year, current_odometer")
        .in("organization_id", orgIds)
        .eq("is_archived", false)
        .order("fleet_number")
        .range(from, to),
    ),
    readAll<VehicleServicePoint>((from, to) =>
      supabase
        .from("vehicle_service_points")
        .select("*")
        .eq("company_id", companyId)
        .order("vehicle_id")
        .range(from, to),
    ),
  ]);

  const readOnly = !canWrite(session);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="mb-1 text-xl font-semibold">{t(locale, "servicePlan")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "servicePlanDesc")}</p>
      </div>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      <fieldset disabled={readOnly} className="contents">
        <ServicePlanBoard
          items={items ?? []}
          vehicles={vehicles ?? []}
          points={points ?? []}
          today={todayIn(session.organization.timezone)}
          locale={locale}
          // Уровень «просмотр» видит регламент, но не получает рабочих полей (B3):
          // иначе ввод пробега уходил в отказ, которого человек не видел.
          canEdit={canEditModule(session, "maintenance")}
        />
      </fieldset>
    </div>
  );
}
