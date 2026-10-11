"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { isValidFeedbackPhotoPath } from "@/lib/feedback/paths";

const MAX_PHOTOS = 8;

/**
 * «Поддержка»: клиент отправляет проблему или идею. Фото уже загружены с клиента
 * напрямую в Storage (см. lib/feedback/photo.ts) — сюда приходят только пути;
 * File через тело action не гоняем (лимит bodySizeLimit). Доставка провайдеру —
 * через экран /platform (без email). Для «проблемы» с согласием — заодно включаем
 * доступ провайдера.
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

  const photoPaths = formData
    .getAll("photoPaths")
    .filter((p): p is string => typeof p === "string")
    .filter((p) => isValidFeedbackPhotoPath(orgId, p))
    .slice(0, MAX_PHOTOS);

  const { error: insertErr } = await supabase.from("feedback_messages").insert({
    organization_id: orgId,
    user_id: session.userId,
    kind,
    message,
    photo_paths: photoPaths,
  });
  if (insertErr) return { ok: false, error: "error" };

  // «Решить проблему» + согласие → включаем доступ провайдера.
  // Согласие — административное решение клиента: обычный сотрудник или
  // провайдер в сессии поддержки его дать не может (13.09).
  if (kind === "problem" && formData.get("consent") === "on" && isAdmin(session) && session.membership) {
    await supabase
      .from("organizations")
      .update({ support_access_enabled: true, support_consent_at: new Date().toISOString() })
      // Согласие — на компанию, не на депо (128).
      .eq("id", session.company?.id ?? orgId);
  }

  revalidatePath("/settings", "layout");
  revalidatePath("/platform");
  return { ok: true };
}
