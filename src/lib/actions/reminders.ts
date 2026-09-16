"use server";

// «Скрыть уведомление» — личная отметка участника (миграция 152).
//
// Права на модули здесь ни при чём: человек прячет строку у СЕБЯ, данные
// компании не меняются. Поэтому гард один — есть ли вообще организация в
// сессии; остальное закрывает RLS, которая пускает участника только к своим
// отметкам.
import { revalidatePath } from "next/cache";
import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/i18n/datetime";
import { dismissExpiresOn } from "@/lib/reminders/dismiss";
import { ActionError } from "./action-error";

export async function dismissReminder(key: string): Promise<void> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const memberId = session.membership?.id;
  // Платформенный наблюдатель приходит без членства: прятать ему нечего.
  if (!memberId) throw new ActionError("Forbidden");

  const reminderKey = key.trim();
  if (!reminderKey || reminderKey.length > 200) throw new ActionError("remHideFailed");

  const supabase = await createClient();
  const today = todayIn(session.organization.timezone);
  const { data, error } = await supabase
    .from("reminder_dismissals")
    .upsert(
      {
        organization_id: session.organization.id,
        member_id: memberId,
        reminder_key: reminderKey,
        expires_on: dismissExpiresOn(today),
      },
      { onConflict: "member_id,reminder_key" },
    )
    // Без select отказ политики неотличим от успеха: ноль строк без ошибки.
    .select("id");
  if (error || !data || data.length === 0) throw new ActionError("remHideFailed");

  revalidatePath("/reminders");
}
