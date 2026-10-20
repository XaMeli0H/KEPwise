// Гард чата и уборка файлов — общие для `actions/chat.ts` и
// `actions/chat-moderation.ts` (274).
//
// Живут отдельно намеренно: файл с «use server» делает КАЖДЫЙ свой экспорт
// server action, вызываемым из браузера (тот же довод, что у
// `lib/auth/platform-guard.ts`). Экспорт `removeChatObjects` из `chat.ts` дал бы
// любому вошедшему удалять служебным ключом произвольные объекты бакета чата.
import "server-only";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { ActionError } from "@/lib/actions/action-error";
import { CHAT_BUCKET } from "./rules";

export type ChatSession = OrgSessionContext & { company: NonNullable<OrgSessionContext["company"]> };

/** Кто вправе быть в чате этой фирмы: прямое членство, не провайдер со стороны. */
export async function requireChatAccess(): Promise<ChatSession> {
  const session = await getSessionContext();
  if (!session?.organization || !session.company) throw new ActionError("errSessionExpired");
  if (!session.membership && !(session.observerMode && session.supportMode)) throw new ActionError("chatProviderClosed");
  return session as ChatSession;
}

/** Убрать объекты бакета служебным ключом. Тихо: сироту доберёт ночная уборка. */
export async function removeChatObjects(paths: string[]): Promise<void> {
  if (!paths.length) return;
  try {
    const { error } = await createAdminClient().storage.from(CHAT_BUCKET).remove(paths);
    if (error) console.error("[chat] files not removed:", error.message);
  } catch (e) {
    console.error("[chat] files not removed:", e instanceof Error ? e.message : e);
  }
}
