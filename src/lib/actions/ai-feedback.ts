"use server";

// Обратная связь по предложениям ИИ («шаг А»): принял / поправил / отклонил.
// Пишется fire-and-forget — сбой записи не мешает работе сотрудника.
// На этих данных строится памятка типичных ошибок для промпта (обучение).

import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";

export type AiFeedbackAction = "accepted" | "edited" | "dismissed";

export async function logAiFeedback(input: {
  kind: "damage_photo" | "import";
  action: AiFeedbackAction;
  /** Что предложил ИИ (структура предложения как есть). */
  suggestion: unknown;
  /** Что в итоге установил человек (для edited/accepted). */
  final?: unknown;
}): Promise<void> {
  try {
    const session = await getSessionContext();
    if (!session?.organization) return;
    const supabase = await createClient();
    await supabase.from("ai_feedback").insert({
      organization_id: session.organization.id,
      user_id: session.userId,
      kind: input.kind,
      action: input.action,
      suggestion: input.suggestion,
      final: input.final ?? null,
    });
  } catch (e) {
    console.error("[ai-feedback] insert failed:", e);
  }
}
