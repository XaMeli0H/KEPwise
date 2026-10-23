import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { AppIcon } from "@/components/ui/app-icon";
import { HandoverWizard } from "@/components/fleet/handover-wizard";
import { getIssueActsForPairs, getLastHandoverDates } from "@/lib/fleet/last-handover";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import { safeNextPath } from "@/lib/auth/safe-next";
import type { HandoverMode } from "@/types/vehicle-handover";

/**
 * Выдача и возврат машины. Один экран на два режима: поля у них одни и те же,
 * различаются только списки — кому выдавать и у кого забирать.
 *
 * Списки готовим здесь, а не в мастере: выдавать можно лишь свободную машину
 * свободному водителю, а забирать — только то, что за человеком числится.
 * Отфильтровав на сервере, мы не даём выбрать заведомо невозможное.
 */
export default async function HandoverPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; employee?: string; back?: string }>;
}) {
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "fleet")) redirect(homePath(session));

  const mode: HandoverMode = sp.mode === "return" ? "return" : "issue";
  const orgId = session.organization.id;
  const supabase = await createClient();
  const locale = resolveLocale(session.profile?.locale);

  const [{ data: employees }, { data: vehicles }] = await Promise.all([
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      // Любой сотрудник, не только водитель: машину и карту получает и управляющий (14.09).
      .is("archived_at", null)
      .order("full_name"),
    supabase
      .from("vehicles")
      .select("id, plate_number, make, model, current_odometer, assigned_employee_id, status")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("plate_number"),
  ]);

  const all = vehicles ?? [];
  const holderOf = new Map(
    all.filter((v) => v.assigned_employee_id).map((v) => [v.assigned_employee_id as string, v.id]),
  );

  // Выдача: свободные машины свободным водителям. Возврат: наоборот — только
  // те, за кем машина числится, и ровно та машина.
  const listedVehicles = all.filter((v) =>
    mode === "issue" ? !v.assigned_employee_id : Boolean(v.assigned_employee_id),
  );
  const listedEmployees = (employees ?? []).filter((e) =>
    mode === "issue" ? !holderOf.has(e.id) : holderOf.has(e.id),
  );

  // При возврате показываем акт, которым машину выдавали: принимающий сверяет
  // пробег и повреждения с тем, что было при выдаче.
  // Показания трекера читаются в той же волне (независимы от актов выдачи).
  // Дата последней передачи у каждой машины — в скобках в списках (23.10).
  const [issueActs, prefills, lastHandover] = await Promise.all([
    mode === "return"
      ? getIssueActsForPairs(
          orgId,
          listedEmployees
            .map((e) => ({ employeeId: e.id, vehicleId: holderOf.get(e.id) ?? "" }))
            .filter((p) => p.vehicleId),
        )
      : Promise.resolve(new Map()),
    loadOdometerPrefills(
      session.organization,
      listedVehicles.map((v) => ({ id: v.id, currentOdometer: v.current_odometer })),
    ),
    getLastHandoverDates(
      orgId,
      listedVehicles.map((v) => v.id),
    ),
  ]);
  const plateById = new Map(all.map((v) => [v.id, v.plate_number]));

  return (
    <div className="space-y-4">
      {/* Выдача — зелёная стрелка вправо, забор — красная влево: направление видно до чтения (23.10). */}
      <h1 className="split-lead page-title">
        <AppIcon
          name={mode === "issue" ? "arrowRight" : "arrowLeft"}
          className={`inline size-5 -translate-y-px ${mode === "issue" ? "text-success" : "text-danger"}`}
        />{" "}
        {t(locale, mode === "issue" ? "handoverIssue" : "handoverReturn")}
      </h1>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <HandoverWizard
          mode={mode}
          orgId={orgId}
          performerName={session.profile?.full_name || ""}
          totalEmployees={(employees ?? []).length}
          employees={listedEmployees.map((e) => {
            const vehicleId = holderOf.get(e.id) ?? null;
            return {
              id: e.id,
              full_name: e.full_name,
              vehicleId,
              vehiclePlate: vehicleId ? (plateById.get(vehicleId) ?? null) : null,
              lastHandoverOn: vehicleId ? (lastHandover.get(vehicleId) ?? null) : null,
            };
          })}
          issueActs={Object.fromEntries(issueActs)}
          prefills={prefills}
          timezone={session.organization.timezone}
          fixedEmployeeId={sp.employee || undefined}
          // Возврат из карточки сотрудника (16.10): после акта — обратно в неё.
          returnTo={sp.back ? safeNextPath(sp.back) : undefined}
          vehicles={listedVehicles.map((v) => ({
            id: v.id,
            plate_number: v.plate_number,
            make: v.make,
            model: v.model,
            current_odometer: v.current_odometer,
            holderId: (v.assigned_employee_id as string | null) ?? null,
            status: v.status as string,
            lastHandoverOn: lastHandover.get(v.id) ?? null,
          }))}
        />
      </div>
    </div>
  );
}
