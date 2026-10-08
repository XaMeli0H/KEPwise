import "server-only";

import { cache } from "react";
import { ActionError } from "@/lib/actions/action-error";
import { scopeOrgIds } from "@/lib/auth/scope";
import { hasModuleAccess } from "@/lib/auth/session";
import { fleetListRight } from "@/lib/fleet/fleet-view";
import { todayIn } from "@/lib/i18n/datetime";
import { getFxDuesByVehicle } from "@/lib/inspection/extinguisher-query";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types/database";
import { deadlineItems, type DeadlinePolicyInput } from "./deadlines";

export const loadDeadlines = cache(async (session: SessionContext): Promise<ReturnType<typeof deadlineItems>> => {
  const organization = session.organization;
  if (!organization) throw new Error("deadlines_without_organization");
  // Второй слой: загрузчик не полагается на гард страницы.
  if (!fleetListRight(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const today = todayIn(organization.timezone);
  // «Все локации» (07.10): машины и документы — из депо с правом на автопарк,
  // полисы — из депо с правом на страхование (scopeOrgIds; в обычном режиме это
  // ровно активная локация). Срок несёт своё депо — строка ведёт в его локацию.
  const fleetOrgIds = scopeOrgIds(session, "fleet");
  // hasModuleAccess уже пускает админа; без права на «Страхование» полисы не читаем вовсе.
  const policyOrgIds = hasModuleAccess(session, "insurance") ? scopeOrgIds(session, "insurance") : [];
  const policiesAllowed = policyOrgIds.length > 0;

  const [docs, policies, vehicles, fx] = await Promise.all([
    // Документы растут вместе с парком: страницами, иначе тихо обрежет на 1000 строк.
    // Все датированные, без отсечки по окну: продлённый срок лежит за окном и
    // должен вытеснить старую строку (currentVehicleDocs в deadlineItems).
    readAll((from, to) =>
      supabase
        .from("vehicle_documents")
        .select("vehicle_id, doc_type, expires_on")
        .in("organization_id", fleetOrgIds)
        .not("expires_on", "is", null)
        .order("id")
        .range(from, to),
    ),
    policiesAllowed
      ? readAll((from, to) =>
          supabase
            .from("insurance_policies")
            .select("organization_id, vehicle_id, kind, insurer, expires_on, main_due_on, notice_months, status")
            .in("organization_id", policyOrgIds)
            .eq("status", "active")
            .order("id")
            .range(from, to),
        )
      : Promise.resolve(null),
    readAll((from, to) =>
      supabase
        .from("vehicles")
        .select("id, plate_number, organization_id")
        .in("organization_id", fleetOrgIds)
        .eq("is_archived", false)
        .order("id")
        .range(from, to),
    ),
    // Огнетушители — как в списке парка: не прочитали, шкала живёт без них.
    getFxDuesByVehicle(fleetOrgIds).catch(() => new Map<string, string>()),
  ]);
  // Неполная выборка дала бы шкалу без части сроков и без признака — лучше упасть (блок покажет границу ошибки).
  if (docs.error) throw new Error(`deadlines_docs_failed: ${docs.error.message}`);
  if (policies?.error) throw new Error(`deadlines_policies_failed: ${policies.error.message}`);
  if (vehicles.error) throw new Error(`deadlines_vehicles_failed: ${vehicles.error.message}`);

  return deadlineItems({
    docs: docs.data,
    policies: policies ? (policies.data as DeadlinePolicyInput[]) : null,
    fx,
    vehicles: new Map(vehicles.data.map((v) => [v.id, { plate: v.plate_number, orgId: v.organization_id }])),
    today,
  });
});
