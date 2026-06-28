import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { InspectionForm } from "@/components/inspection/inspection-form";
import { getVehicleInspections } from "@/lib/inspection/query";
import {
  INSPECTION_EQUIPMENT,
  type InspectionEquipmentKey,
  type Vehicle,
} from "@/types/database";

const EQUIP_KEY: Record<InspectionEquipmentKey, string> = {
  driver_folder: "inspDriverFolder",
  cargo_net: "inspCargoNet",
  warning_triangle: "inspWarningTriangle",
  first_aid_kit: "inspFirstAidKit",
  hand_truck: "inspHandTruck",
  fire_extinguisher: "inspFireExtinguisher",
  safety_shoes: "inspSafetyShoes",
  safety_vest: "inspSafetyVest",
};

export default async function InspectionRecordPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "inspection") && !hasModuleAccess(session, "fleet")) {
    redirect("/fleet");
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: vehicle }, history] = await Promise.all([
    supabase.from("vehicles").select("*").eq("id", id).eq("organization_id", orgId).single(),
    getVehicleInspections(orgId, id),
  ]);
  if (!vehicle) notFound();
  const v = vehicle as Vehicle;
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-extrabold tracking-wide">{v.plate_number}</h1>
        <p className="text-sm text-muted-foreground">
          {[v.make, v.model].filter(Boolean).join(" ")} · № {v.fleet_number}
        </p>
      </div>

      {(canEditModule(session, "inspection") || canEditModule(session, "fleet")) && (
        <InspectionForm vehicleId={id} defaultOdometer={v.current_odometer} />
      )}

      {history.length > 0 && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-3 text-sm font-semibold">{t(locale, "inspectionHistory")}</p>
          <ul className="space-y-2">
            {history.map((h) => {
              const present = INSPECTION_EQUIPMENT.filter((k) => h.equipment?.[k]).length;
              return (
                <li key={h.id} className="rounded-xl border border-border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {h.inspected_on}
                      {h.authorName ? (
                        <span className="font-normal text-muted-foreground"> · 👤 {h.authorName}</span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {h.condition != null && <span>{h.condition}/10</span>}
                      {h.odometer != null && <span>{h.odometer.toLocaleString(locale)} km</span>}
                      <span>
                        ✓ {present}/{INSPECTION_EQUIPMENT.length}
                      </span>
                    </span>
                  </div>
                  {INSPECTION_EQUIPMENT.some((k) => !h.equipment?.[k]) && (
                    <p className="mt-1 text-xs text-danger">
                      {t(locale, "inspectionMissing")}:{" "}
                      {INSPECTION_EQUIPMENT.filter((k) => !h.equipment?.[k])
                        .map((k) => t(locale, EQUIP_KEY[k]))
                        .join(", ")}
                    </p>
                  )}
                  {h.notes && <p className="mt-1 text-xs text-muted-foreground">{h.notes}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
