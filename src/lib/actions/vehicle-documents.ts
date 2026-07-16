// src/lib/actions/vehicle-documents.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import type { VehicleDocumentType } from "@/types/database";

async function requireVehicleDocAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) throw new Error("Unauthorized");
  const ok =
    canEditModule(session, "fleet") ||
    canEditModule(session, "maintenance");
  if (!ok) throw new Error("Forbidden");
  return session;
}

export async function addVehicleDocument(input: {
  vehicle_id: string;
  doc_type: VehicleDocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  file_path?: string | null;
}) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  await assertOwned(supabase, "vehicles", input.vehicle_id, session.organization!.id, "vehicle_not_found");
  const { error } = await supabase.from("vehicle_documents").insert({
    organization_id: session.organization!.id,
    vehicle_id: input.vehicle_id,
    doc_type: input.doc_type,
    provider: input.provider ?? null,
    number: input.number ?? null,
    issued_on: input.issued_on ?? null,
    expires_on: input.expires_on ?? null,
    file_path: input.file_path ?? null,
  });
  if (error) throw new Error(error.message);
  revalidatePath(`/fleet/${input.vehicle_id}`);
  revalidatePath("/reminders");
}

export async function updateVehicleDocument(input: {
  id: string;
  vehicle_id: string;
  doc_type?: VehicleDocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
}) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.doc_type !== undefined) patch.doc_type = input.doc_type;
  if (input.provider !== undefined) patch.provider = input.provider;
  if (input.number !== undefined) patch.number = input.number;
  if (input.issued_on !== undefined) patch.issued_on = input.issued_on;
  if (input.expires_on !== undefined) patch.expires_on = input.expires_on;
  const { error } = await supabase
    .from("vehicle_documents")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath(`/fleet/${input.vehicle_id}`);
}

export async function deleteVehicleDocument(input: { id: string; vehicle_id: string }) {
  const session = await requireVehicleDocAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicle_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath(`/fleet/${input.vehicle_id}`);
  revalidatePath("/reminders");
}
