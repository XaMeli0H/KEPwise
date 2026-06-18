// src/lib/actions/maintenance.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import type { RepairSeverity, RepairStatus } from "@/types/database";

async function requireMaintenanceAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) throw new Error("Unauthorized");
  if (!hasModuleAccess(session, "maintenance") && session.membership.role !== "admin") {
    throw new Error("Forbidden");
  }
  return session;
}

export type RepairInput = {
  vehicleId: string;
  occurredOn: string;
  severity: RepairSeverity;
  description: string;
  isExternal: boolean;
  serviceName?: string;
  underWarranty: boolean;
  status: RepairStatus;
  laborCost: number;
  invoiceNumber?: string;
  odometer?: number | null;
  comment?: string;
};

export async function addRepair(input: RepairInput) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("repairs")
    .insert({
      organization_id: session.organization!.id,
      vehicle_id: input.vehicleId,
      occurred_on: input.occurredOn,
      severity: input.severity,
      description: input.description,
      is_external: input.isExternal,
      service_name: input.serviceName ?? "",
      under_warranty: input.underWarranty,
      status: input.status,
      labor_cost: input.laborCost,
      invoice_number: input.invoiceNumber ?? "",
      odometer: input.odometer ?? null,
      comment: input.comment ?? "",
      recorded_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
  return data.id as string;
}

export async function updateRepair(input: { id: string } & Partial<RepairInput>) {
  await requireMaintenanceAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.occurredOn !== undefined) patch.occurred_on = input.occurredOn;
  if (input.severity !== undefined) patch.severity = input.severity;
  if (input.description !== undefined) patch.description = input.description;
  if (input.isExternal !== undefined) patch.is_external = input.isExternal;
  if (input.serviceName !== undefined) patch.service_name = input.serviceName;
  if (input.underWarranty !== undefined) patch.under_warranty = input.underWarranty;
  if (input.status !== undefined) patch.status = input.status;
  if (input.laborCost !== undefined) patch.labor_cost = input.laborCost;
  if (input.invoiceNumber !== undefined) patch.invoice_number = input.invoiceNumber;
  if (input.odometer !== undefined) patch.odometer = input.odometer;
  if (input.comment !== undefined) patch.comment = input.comment;
  const { error } = await supabase.from("repairs").update(patch).eq("id", input.id);
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}

export async function deleteRepair(id: string) {
  await requireMaintenanceAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("repairs").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}

export type RepairPartInput = {
  repairId: string;
  name: string;
  partNumber?: string;
  supplier?: string;
  cost: number;
  installOdometer?: number | null;
};

export async function addRepairPart(input: RepairPartInput) {
  const session = await requireMaintenanceAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("repair_parts").insert({
    organization_id: session.organization!.id,
    repair_id: input.repairId,
    name: input.name,
    part_number: input.partNumber ?? "",
    supplier: input.supplier ?? "",
    cost: input.cost,
    install_odometer: input.installOdometer ?? null,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}

export async function deleteRepairPart(id: string) {
  await requireMaintenanceAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("repair_parts").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/maintenance", "layout");
}
