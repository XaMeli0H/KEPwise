// src/lib/actions/whats-new.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { WHATS_NEW_VERSION } from "@/lib/whats-new";

/**
 * «Прочитал». Записываем текущую версию заметки, а не флаг: следующая заметка
 * получит новую версию и покажется снова — ровно один раз.
 *
 * Версия берётся из кода, а не из формы: иначе подделанный запрос выставил бы
 * произвольное значение и заметка перестала бы показываться навсегда.
 */
export async function dismissWhatsNew() {
  const session = await getSessionContext();
  if (!session) throw new ActionError("Unauthorized");

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ whats_new_seen: WHATS_NEW_VERSION })
    .eq("id", session.userId);
  if (error) throw new Error(error.message);

  revalidatePath("/", "layout");
}
