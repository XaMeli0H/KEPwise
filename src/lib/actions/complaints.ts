// src/lib/actions/complaints.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { findOrCreateTour } from "@/lib/tours/resolve";
import { assertOwned } from "./ownership";
import type {
  ComplaintType,
  ComplaintGlsStatus,
  ComplaintInternalStatus,
} from "@/types/database";

async function requireClaimsAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "claims")) {
    throw new ActionError("Forbidden");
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
  /** Тур: id существующего (из селекта формы)… */
  tourId?: string | null;
  /** …или номер с бумаги (Vision/пакет): тур находится или создаётся. */
  tourNumber?: string | null;
  /** Ключи фото бумаг в бакете documents (жалоба из фото; бумаг может быть 2). */
  sourcePhotoPaths?: string[];
};

// tourId приоритетнее; tourNumber (с бумаги) — find-or-create: пользователь
// видел номер в карточке/форме до сохранения, тихого мусора от OCR нет.
async function resolveComplaintTourId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  input: Pick<ComplaintInput, "tourId" | "tourNumber">,
): Promise<string | null | undefined> {
  if (input.tourId !== undefined) return input.tourId || null;
  if (input.tourNumber !== undefined) {
    if (!input.tourNumber?.trim()) return null;
    const tour = await findOrCreateTour(supabase, orgId, input.tourNumber);
    return tour?.id ?? null;
  }
  return undefined; // поле не трогали
}

export async function addComplaint(input: ComplaintInput) {
  const session = await requireClaimsAccess();
  const supabase = await createClient();
  await assertOwned(supabase, "employees", input.driverId, session.organization!.id, "driver_not_found");
  const tourId = await resolveComplaintTourId(supabase, session.organization!.id, input);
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
      tour_id: tourId ?? null,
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
  const session = await requireClaimsAccess();
  const supabase = await createClient();
  const patch: Record<string, unknown> = {};
  const tourId = await resolveComplaintTourId(supabase, session.organization!.id, input);
  if (tourId !== undefined) patch.tour_id = tourId;
  if (input.parcelNumber !== undefined) patch.parcel_number = input.parcelNumber;
  if (input.driverId !== undefined) patch.driver_id = input.driverId || null;
  if (input.occurredOn !== undefined) patch.occurred_on = input.occurredOn;
  if (input.type !== undefined) patch.type = input.type;
  if (input.description !== undefined) patch.description = input.description;
  if (input.glsStatus !== undefined) patch.gls_status = input.glsStatus;
  if (input.internalStatus !== undefined) patch.internal_status = input.internalStatus;
  if (input.value !== undefined) patch.value = input.value;
  if (input.comment !== undefined) patch.comment = input.comment;
  const { error } = await supabase
    .from("complaints")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/complaints", "layout");
}

export async function deleteComplaint(id: string) {
  const session = await requireClaimsAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("complaints")
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/complaints", "layout");
}
