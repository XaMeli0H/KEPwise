"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { resolvePostalZone } from "@/lib/fleet/geozone";
import type {
  VehicleStatus,
  VehicleType,
  VehicleClass,
  VehicleFuelType,
} from "@/types/database";

async function requireFleetAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  if (!hasModuleAccess(session, "fleet") && session.membership.role !== "admin") {
    throw new Error("Forbidden");
  }
  return session;
}

export type VehicleFormInput = {
  fleet_number: string;
  plate_number: string;
  vehicle_type: VehicleType;
  vehicle_class: VehicleClass;
  make: string;
  model: string;
  year?: number | null;
  vin?: string | null;
  current_odometer: number;
  last_service_odometer: number;
  service_interval_km: number;
  status: VehicleStatus;
  fuel_type: VehicleFuelType;
  avg_fuel_consumption?: number | null;
  assigned_employee_id?: string | null;
  gls_tour_number?: string | null;
  postal_code?: string | null;
  geo_zone?: string | null;
  warranty_expires_at?: string | null;
  warranty_dealer_name?: string | null;
  has_scanner: boolean;
  has_fire_extinguisher: boolean;
  has_cargo_net: boolean;
  has_blaue_mappe: boolean;
};

export async function createVehicle(input: VehicleFormInput) {
  const session = await requireFleetAccess();
  const supabase = await createClient();

  let geoZone = input.geo_zone ?? null;
  if (input.postal_code && !geoZone) {
    geoZone = await resolvePostalZone(input.postal_code);
  }

  const { data, error } = await supabase
    .from("vehicles")
    .insert({
      organization_id: session.organization!.id,
      ...input,
      geo_zone: geoZone,
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);
  revalidatePath("/fleet");
  return data.id;
}

export async function updateVehicle(id: string, input: VehicleFormInput) {
  const session = await requireFleetAccess();
  const supabase = await createClient();

  let geoZone = input.geo_zone ?? null;
  if (input.postal_code && !geoZone) {
    geoZone = await resolvePostalZone(input.postal_code);
  }

  const { error } = await supabase
    .from("vehicles")
    .update({ ...input, geo_zone: geoZone })
    .eq("id", id)
    .eq("organization_id", session.organization!.id);

  if (error) throw new Error(error.message);
  revalidatePath("/fleet");
  revalidatePath(`/fleet/${id}`);
}

export async function recordOdometer(
  vehicleId: string,
  odometer: number,
  comment = "",
) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error: entryError } = await supabase
    .from("vehicle_odometer_entries")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      odometer,
      recorded_by: session.userId,
      comment,
    });

  if (entryError) throw new Error(entryError.message);

  const { error: vehicleError } = await supabase
    .from("vehicles")
    .update({ current_odometer: odometer })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);

  if (vehicleError) throw new Error(vehicleError.message);

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
}

export async function archiveVehicle(vehicleId: string) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("assigned_employee_id, fleet_number")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .single();

  if (!vehicle) throw new Error("Vehicle not found");

  const { data: replacementId } = await supabase.rpc(
    "suggest_replacement_vehicle",
    { p_vehicle_id: vehicleId },
  );

  const { error } = await supabase
    .from("vehicles")
    .update({
      is_archived: true,
      archived_at: new Date().toISOString(),
      status: "out_of_service",
      replacement_suggested_vehicle_id: replacementId,
    })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);

  if (error) throw new Error(error.message);

  if (vehicle.assigned_employee_id) {
    await supabase
      .from("vehicle_assignments")
      .update({ released_at: new Date().toISOString() })
      .eq("vehicle_id", vehicleId)
      .is("released_at", null);
  }

  await supabase.from("vehicle_status_events").insert({
    organization_id: orgId,
    vehicle_id: vehicleId,
    previous_status: null,
    new_status: "out_of_service",
    event_type: "archived",
    actor_id: session.userId,
    comment: "Vehicle archived",
  });

  if (replacementId) {
    await supabase.from("notifications").insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      kind: "replacement_suggested",
      title: `Replacement suggested for ${vehicle.fleet_number}`,
      body: "A replacement vehicle is available. Confirm to assign the driver.",
    });
  }

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicleId}`);
  return replacementId as string | null;
}

export async function confirmReplacement(
  archivedVehicleId: string,
  replacementVehicleId: string,
) {
  const session = await requireFleetAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: archived } = await supabase
    .from("vehicles")
    .select("assigned_employee_id, fleet_number")
    .eq("id", archivedVehicleId)
    .eq("organization_id", orgId)
    .single();

  const driverId = archived?.assigned_employee_id;
  if (!driverId) throw new Error("No driver to reassign");

  const { error: assignError } = await supabase
    .from("vehicles")
    .update({
      assigned_employee_id: driverId,
      status: "active",
    })
    .eq("id", replacementVehicleId)
    .eq("organization_id", orgId);

  if (assignError) throw new Error(assignError.message);

  await supabase.from("vehicle_assignments").insert({
    organization_id: orgId,
    vehicle_id: replacementVehicleId,
    employee_id: driverId,
    assigned_by: session.userId,
    comment: `Replacement for archived vehicle ${archivedVehicleId}`,
  });

  await supabase
    .from("vehicles")
    .update({
      replacement_suggested_vehicle_id: null,
      assigned_employee_id: null,
    })
    .eq("id", archivedVehicleId);

  revalidatePath("/fleet");
}

export async function markNotificationRead(notificationId: string) {
  const session = await getSessionContext();
  if (!session?.organization) throw new Error("Unauthorized");

  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("organization_id", session.organization.id);

  revalidatePath("/fleet");
}
