"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";

const MAX_PHOTOS = 8;

/**
 * «Поддержка»: клиент отправляет проблему или идею с фото. Доставка провайдеру — через
 * экран /platform (без email). Для «проблемы» с согласием — заодно включаем доступ провайдера.
 */
export async function submitFeedback(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionContext();
  if (!session?.organization) return { ok: false, error: "unauthorized" };

  const kind = formData.get("kind") === "problem" ? "problem" : "idea";
  const message = String(formData.get("message") ?? "").trim();
  if (!message) return { ok: false, error: "error" };

  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: row, error: insertErr } = await supabase
    .from("feedback_messages")
    .insert({
      organization_id: orgId,
      user_id: session.userId,
      kind,
      message,
      photo_paths: [],
    })
    .select("id")
    .single();
  if (insertErr || !row) return { ok: false, error: "error" };

  // Загружаем до 8 фото (любой формат). Ошибка одного файла не валит отправку.
  const files = formData
    .getAll("photos")
    .filter((f): f is File => f instanceof File && f.size > 0)
    .slice(0, MAX_PHOTOS);

  const uploaded: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "_";
    const path = `${orgId}/feedback/${row.id}/${Date.now()}-${i}-${safeName}`;
    const { error } = await supabase.storage
      .from(STORAGE_BUCKETS.documents)
      .upload(path, file, { upsert: false });
    if (!error) uploaded.push(path);
  }

  if (uploaded.length > 0) {
    await supabase
      .from("feedback_messages")
      .update({ photo_paths: uploaded })
      .eq("id", row.id);
  }

  // «Решить проблему» + согласие → включаем доступ провайдера.
  if (kind === "problem" && formData.get("consent") === "on") {
    await supabase
      .from("organizations")
      .update({ support_access_enabled: true, support_consent_at: new Date().toISOString() })
      .eq("id", orgId);
  }

  revalidatePath("/settings");
  revalidatePath("/platform");
  return { ok: true };
}
