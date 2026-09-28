// Лента чата (202): что читаем и как листаем. Общая для страницы (первая
// страница на сервере) и браузера (старые страницы, живые события).
//
// Лента — ключ-курсор (created_at, id), страница 50, всегда с `.limit()`:
// чату `readAll` не нужен и был бы вредом (у большой фирмы — сотни тысяч строк
// в год). Вложения приезжают вложенным ресурсом того же запроса; RLS отдаёт
// их только у неудалённых сообщений.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChatAttachment, ChatMessage } from "@/types/database";
import { CHAT_CATCHUP_LIMIT, CHAT_PAGE_SIZE } from "./rules";

export const CHAT_MESSAGE_SELECT =
  "id, organization_id, posted_from_org_id, author_id, client_id, body, attachment_count, created_at, edited_at, deleted_at, deleted_by, delete_kind, updated_at, company_chat_attachments(id, message_id, kind, storage_path, file_name, size_bytes, width, height), company_chat_reactions(emoji, user_id, created_at)";

export type ChatFeedAttachment = Pick<
  ChatAttachment,
  "id" | "message_id" | "kind" | "storage_path" | "file_name" | "size_bytes" | "width" | "height"
>;

export type ChatFeedReaction = { emoji: string; user_id: string; created_at: string };

export type ChatFeedMessage = ChatMessage & {
  company_chat_attachments?: ChatFeedAttachment[];
  company_chat_reactions?: ChatFeedReaction[];
};

export interface ChatDirectory {
  /** `role` — из членства сейчас (владелец / админ компании), не из сообщения. */
  members: { id: string; name: string; orgs: string[]; role: "owner" | "admin" | null }[];
  locations: { id: string; name: string; isHead: boolean }[];
  /** Бывшие участники с неудалёнными сообщениями — только админу (стирание по ст. 17). */
  former?: { id: string; name: string }[];
}

/**
 * Фильтр PostgREST «строго раньше курсора» по паре (created_at, id). Значения в
 * кавычках: во времени есть «+» и «:», а `or()` разбирает запятые и скобки.
 */
export function beforeCursor(cursor: { created_at: string; id: string }): string {
  const ts = `"${cursor.created_at}"`;
  return `created_at.lt.${ts},and(created_at.eq.${ts},id.lt.${cursor.id})`;
}

/** Фильтр «строго позже курсора» — зеркало `beforeCursor` (дозапрос после переподключения). */
export function afterCursor(cursor: { created_at: string; id: string }): string {
  const ts = `"${cursor.created_at}"`;
  return `created_at.gt.${ts},and(created_at.eq.${ts},id.gt.${cursor.id})`;
}

/** Страница старше курсора (по убыванию из базы → по возрастанию для ленты). */
export async function fetchOlder(
  supabase: SupabaseClient,
  companyId: string,
  cursor: { created_at: string; id: string },
): Promise<{ messages: ChatFeedMessage[]; hasMore: boolean } | null> {
  const { data, error } = await supabase
    .from("company_chat_messages")
    .select(CHAT_MESSAGE_SELECT)
    .eq("organization_id", companyId)
    .or(beforeCursor(cursor))
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(CHAT_PAGE_SIZE + 1);
  if (error) return null;
  const rows = (data ?? []) as unknown as ChatFeedMessage[];
  return { messages: rows.slice(0, CHAT_PAGE_SIZE).reverse(), hasMore: rows.length > CHAT_PAGE_SIZE };
}

/**
 * Сообщения строго после последнего известного, по возрастанию, не больше
 * `CHAT_CATCHUP_LIMIT + 1`: лишняя строка говорит «пропущено больше лимита»
 * (решает `catchUpPlan`).
 */
export async function fetchSince(
  supabase: SupabaseClient,
  companyId: string,
  cursor: { created_at: string; id: string },
): Promise<ChatFeedMessage[] | null> {
  const { data, error } = await supabase
    .from("company_chat_messages")
    .select(CHAT_MESSAGE_SELECT)
    .eq("organization_id", companyId)
    .or(afterCursor(cursor))
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(CHAT_CATCHUP_LIMIT + 1);
  if (error) return null;
  return (data ?? []) as unknown as ChatFeedMessage[];
}

/** Последние сообщения (конец ленты: пустая лента или пропущено больше лимита). */
export async function fetchLatest(
  supabase: SupabaseClient,
  companyId: string,
  limit = CHAT_PAGE_SIZE,
): Promise<ChatFeedMessage[] | null> {
  const { data, error } = await supabase
    .from("company_chat_messages")
    .select(CHAT_MESSAGE_SELECT)
    .eq("organization_id", companyId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(Math.min(limit, CHAT_CATCHUP_LIMIT));
  if (error) return null;
  return ((data ?? []) as unknown as ChatFeedMessage[]).reverse();
}

/** Одно сообщение по id (событие канала несёт только id). */
export async function fetchMessage(supabase: SupabaseClient, id: string): Promise<ChatFeedMessage | null> {
  const { data, error } = await supabase
    .from("company_chat_messages")
    .select(CHAT_MESSAGE_SELECT)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return data as unknown as ChatFeedMessage;
}
