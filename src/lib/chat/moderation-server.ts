// Что человек скрыл у себя в чате (274): авторы под мьютом и сообщения, спрятанные
// его жалобой. Для первой страницы ленты (`chat/page.tsx`) — пользовательским
// клиентом под RLS (видны только свои строки), два запроса одной волной.
// Жалобы копятся (до 20 в сутки, хранятся 24 месяца) — читаем страницами.
import "server-only";
import { readAll } from "@/lib/supabase/paged";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

export async function readChatModeration(
  supabase: Db,
  companyId: string,
  userId: string,
): Promise<{ mutedAuthors: string[]; hiddenMessages: string[] }> {
  const [mutes, reports] = await Promise.all([
    readAll<{ muted_user_id: string }>((from, to) =>
      supabase
        .from("company_chat_mutes")
        .select("muted_user_id")
        .eq("organization_id", companyId)
        .eq("user_id", userId)
        .order("muted_user_id")
        .range(from, to),
    ),
    readAll<{ message_id: string | null }>((from, to) =>
      supabase
        .from("company_chat_reports")
        .select("message_id")
        .eq("organization_id", companyId)
        .eq("reporter_id", userId)
        .eq("hidden", true)
        .not("message_id", "is", null)
        .order("message_id")
        .range(from, to),
    ),
  ]);
  // Не прочитали — не показываем ленту, как и при сбое самой ленты: молча
  // вернуть скрытого автора человеку, который его скрыл, хуже ошибки.
  if (mutes.error) throw new Error(`chat_mutes_unavailable: ${mutes.error.message}`);
  if (reports.error) throw new Error(`chat_hidden_unavailable: ${reports.error.message}`);
  return {
    mutedAuthors: mutes.data.map((r) => r.muted_user_id),
    hiddenMessages: reports.data.map((r) => r.message_id).filter((id): id is string => Boolean(id)),
  };
}
