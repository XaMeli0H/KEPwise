// src/lib/actions/complaints.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import type {
  ComplaintType,
  ComplaintGlsStatus,
  ComplaintInternalStatus,
} from "@/types/database";

async function requireClaimsAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) throw new Error("Unauthorized");
  if (!canEditModule(session, "claims")) {
    throw new Error("Forbidden");
  }
  return session;
}

export type ComplaintInput = {
  parcelNumber?: string;
  driverId?: string | null;
  occurredOn: string;
  type: ComplaintType;
  description: string;
  glsStatus: ComplaintGlsStatus;
  internalStatus: ComplaintInternalStatus;
  value: number;
  comment?: string;
  /** Ключи фото бумаг в бакете documents (жалоба из фото; бумаг может быть 2). */
  sourcePhotoPaths?: string[];
};

export async function addComplaint(input: ComplaintInput) {
  const session = await requireClaimsAccess();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("complaints")
    .insert({
      organization_id: session.organization!.id,
      parcel_number: input.parcelNumber ?? "",
      driver_id: input.driverId || null,
      occurred_on: input.occurredOn,
      type: input.type,
      description: input.description,
      gls_status: input.glsStatus,
      internal_status: input.internalStatus,
      value: input.value,
      comment: input.comment ?? "",
      source_photo_paths: input.sourcePhotoPaths ?? [],
      recorded_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/complaints", "layout");
  return data.id as string;
}

export async function updateComplaint(input: { id: string } & Partial<ComplaintInput>) {
  await requireClaimsAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  if (input.parcelNumber !== undefined) patch.parcel_number = input.parcelNumber;
  if (input.driverId !== undefined) patch.driver_id = input.driverId || null;
  if (input.occurredOn !== undefined) patch.occurred_on = input.occurredOn;
  if (input.type !== undefined) patch.type = input.type;
  if (input.description !== undefined) patch.description = input.description;
  if (input.glsStatus !== undefined) patch.gls_status = input.glsStatus;
  if (input.internalStatus !== undefined) patch.internal_status = input.internalStatus;
  if (input.value !== undefined) patch.value = input.value;
  if (input.comment !== undefined) patch.comment = input.comment;
  const { error } = await supabase.from("complaints").update(patch).eq("id", input.id);
  if (error) throw new Error(error.message);
  revalidatePath("/complaints", "layout");
}

export async function deleteComplaint(id: string) {
  await requireClaimsAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("complaints").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/complaints", "layout");
}
