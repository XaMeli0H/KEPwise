// src/lib/actions/ai-consent.ts — согласие человека на ИИ-функции (272, спек
// 2026-10-19-ai-consent-design). Правила и смысл дат — src/lib/ai/consent.ts.
//
// Профиль — источник правды: две даты, отзыв дату согласия не стирает. Демо-аккаунт
// общий на всех посетителей — его согласие живёт только в куке этого браузера
// (образец `kw-look` в appearance.ts); куку ставит сервер (Set-Cookie), иначе в
// Safari она жила бы 7 дней (ITP).
"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { isDemoEmail } from "@/lib/demo/constants";
import { AI_CONSENT_COOKIE, AI_CONSENT_COOKIE_MAX_AGE } from "@/lib/ai/consent";

/**
 * Запись в профиль: ноль строк без ошибки — RLS отказала молча («users can update
 * own profile» пускает только свою строку); тогда согласие не сохранилось, и диалог
 * обязан сказать об этом, а не закрыться.
 */
function assertSaved(res: { data: { id: string }[] | null; error: unknown }) {
  if (res.error || !res.data?.length) throw new ActionError("error");
}

/**
 * «Zustimmen» (granted = true) из диалога или Профиля; «Widerrufen» (false) из Профиля.
 * Личная настройка: режим «только чтение» по подписке ей не мешает, как и оформлению.
 */
export async function setAiConsent(granted: boolean) {
  const session = await getSessionContext();
  if (!session) throw new ActionError("Unauthorized");
  const now = new Date().toISOString();
  if (isDemoEmail(session.email)) {
    const store = await cookies();
    if (granted) {
      store.set(AI_CONSENT_COOKIE, now, { path: "/", maxAge: AI_CONSENT_COOKIE_MAX_AGE, sameSite: "lax" });
    } else {
      store.delete(AI_CONSENT_COOKIE);
    }
  } else {
    const supabase = await createClient();
    // Согласие: новая дата и снятый отзыв. Отзыв: только дата отзыва — дата согласия
    // остаётся как факт (ст. 7(1) DSGVO), см. миграцию 272.
    const values = granted
      ? { ai_consent_at: now, ai_consent_revoked_at: null }
      : { ai_consent_revoked_at: now };
    assertSaved(await supabase.from("profiles").update(values).eq("id", session.userId).select("id"));
  }
  revalidatePath("/", "layout");
}
