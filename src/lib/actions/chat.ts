"use server";

// Чат фирмы (202) — второй слой защиты. Все ЗАПИСИ идут отсюда: сессия →
// компания из сессии (никогда из формы) → гард → функция базы
// пользовательским клиентом → код отказа в `ActionError`. ЧТЕНИЕ ленты — из
// браузера под RLS, без функции Vercel и без сборки сессии на страницу ленты.
//
// Биллинг (§ 10, Р16): писать и править — только при `canWrite`; удалить своё,
// админу удалить чужое и стереть по ст. 17 — можно и в read_only: удаление
// персональных данных — не пользование сервисом.
//
// Поддержка KEPwise (решение владельца 28.09): хост читает и пишет только в
// активной сессии поддержки — тот же путь, что у остальных модулей; без сессии
// гард отвечает `chatProviderClosed` словами. База держит то же правило сама
// (`chat_support_company_ids`).
import { after } from "next/server";
import { getSessionContext, canWrite, type OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ActionError } from "./action-error";
import {
  CHAT_BUCKET,
  CHAT_ERROR_KEYS,
  CHAT_MAX_ATTACHMENTS,
  CHAT_MAX_BODY,
  CHAT_FILE_MAX_BYTES,
  chatErrorCode,
} from "@/lib/chat/rules";
import { isOwnChatPath, looksLikeJpeg, storedTypeMatches, type ChatAttachmentKind } from "@/lib/chat/attachments";
import { cleanFileName } from "@/lib/storage/uploaded-object-server";
import { notifyChatMessage } from "@/lib/chat/notify-server";
import { graphemeCount, isReactionEmoji } from "@/lib/chat/emoji";
import type { ChatMessage } from "@/types/database";

type ChatSession = OrgSessionContext & { company: NonNullable<OrgSessionContext["company"]> };

/** Кто вправе быть в чате этой фирмы: прямое членство, не провайдер со стороны. */
async function requireChatAccess(): Promise<ChatSession> {
  const session = await getSessionContext();
  if (!session?.organization || !session.company) throw new ActionError("errSessionExpired");
  if (!session.membership && !(session.observerMode && session.supportMode)) throw new ActionError("chatProviderClosed");
  return session as ChatSession;
}

/** Код отказа функции базы → ключ словаря, который покажет клиент. */
function dbError(message: string | null | undefined): ActionError {
  const code = chatErrorCode(message);
  if (code === "forbidden") return new ActionError("errNoRightsHere");
  if (code === "not_found") return new ActionError("errRecordGone");
  return new ActionError(CHAT_ERROR_KEYS[code] ?? "error");
}

function adminClient() {
  try {
    return createAdminClient();
  } catch {
    throw new ActionError("serviceKeyMissing");
  }
}

/** Убрать объекты бакета служебным ключом. Тихо: сироту доберёт ночная уборка. */
async function removeChatObjects(paths: string[]): Promise<void> {
  if (!paths.length) return;
  try {
    const { error } = await createAdminClient().storage.from(CHAT_BUCKET).remove(paths);
    if (error) console.error("[chat] files not removed:", error.message);
  } catch (e) {
    console.error("[chat] files not removed:", e instanceof Error ? e.message : e);
  }
}

export interface ChatAttachmentInput {
  path: string;
  kind: ChatAttachmentKind;
  name: string;
  width?: number | null;
  height?: number | null;
}

/**
 * Файл уже в бакете (браузер положил сам). Сверяем: путь в своей папке, объект
 * есть, размер в потолке, тип тот, что кладёт наш загрузчик; у фото — ещё и
 * первые байты JPEG. Не прошёл — объект убирается, сообщение не пишется.
 */
async function verifyAttachment(
  admin: ReturnType<typeof createAdminClient>,
  a: ChatAttachmentInput,
  companyId: string,
  userId: string,
): Promise<void> {
  if (!isOwnChatPath(a?.path, companyId, userId) || (a.kind !== "image" && a.kind !== "file")) {
    throw new ActionError("errValueUnsupported");
  }
  const bucket = admin.storage.from(CHAT_BUCKET);
  const { data: info, error } = await bucket.info(a.path);
  if (error || !info) throw new ActionError("errUploadFailed");
  const size = Number(info.size ?? (info.metadata as { size?: number } | undefined)?.size ?? 0);
  const type = info.contentType ?? (info.metadata as { mimetype?: string } | undefined)?.mimetype ?? null;
  const reject = async (code: string): Promise<never> => {
    await removeChatObjects([a.path]);
    throw new ActionError(code);
  };
  if (size <= 0 || size > CHAT_FILE_MAX_BYTES) await reject("errFileTooLarge");
  if (!storedTypeMatches(type, a.kind)) await reject("docFileUnsupported");
  if (a.kind === "image") {
    // Сжатое фото — сотни килобайт: проверка первых байт стоит одного скачивания.
    const file = await bucket.download(a.path);
    if (file.error || !file.data) throw new ActionError("errUploadFailed");
    const head = new Uint8Array(await file.data.slice(0, 4).arrayBuffer());
    if (!looksLikeJpeg(head)) await reject("docFileUnsupported");
  }
}

/**
 * Отправить сообщение. `clientId` — идемпотентность: повтор той же отправки на
 * плохой сети возвращает уже записанное, а не второе сообщение (Р17).
 */
export async function sendChatMessage(input: {
  clientId: string;
  body: string;
  attachments?: ChatAttachmentInput[];
}): Promise<ChatMessage> {
  const session = await requireChatAccess();
  if (!canWrite(session)) throw new ActionError("chatReadOnly");
  const companyId = session.company.id;
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];
  if (attachments.length > CHAT_MAX_ATTACHMENTS) throw new ActionError("chatErrTooManyFiles");
  // Длина — в видимых знаках (графемах): эмодзи с клавиатуры не «съедают» лимит.
  if (typeof input.body === "string" && graphemeCount(input.body) > CHAT_MAX_BODY) throw new ActionError("chatErrTooLong");

  if (attachments.length) {
    const admin = adminClient();
    for (const a of attachments) await verifyAttachment(admin, a, companyId, session.userId);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_post_message", {
    p_company: companyId,
    p_client_id: input.clientId,
    p_body: typeof input.body === "string" ? input.body : "",
    p_attachments: attachments.map((a) => ({
      path: a.path,
      kind: a.kind,
      name: cleanFileName(a.name),
      width: Number.isFinite(a.width) ? Math.round(a.width as number) : null,
      height: Number.isFinite(a.height) ? Math.round(a.height as number) : null,
    })),
    p_from_org: session.organization.id,
  });
  if (error || !data) {
    // Отказ записи — загруженное убираем: в бакете не должно остаться файла без строки.
    await removeChatObjects(attachments.map((a) => a.path));
    throw dbError(error?.message);
  }
  const message = data as ChatMessage;
  // Этап 2 (push) наполнит notifyChatMessage; ответ человеку рассылку не ждёт.
  after(() =>
    notifyChatMessage({ companyId, messageId: message.id, authorId: session.userId }).catch((e) =>
      console.error("[chat] notify failed:", e instanceof Error ? e.message : e),
    ),
  );
  return message;
}

/** Правка своего: 1 час (решение владельца 28.09). В read_only — нельзя. */
export async function editChatMessage(id: string, body: string): Promise<ChatMessage> {
  const session = await requireChatAccess();
  if (!canWrite(session)) throw new ActionError("chatReadOnly");
  if (typeof body === "string" && graphemeCount(body) > CHAT_MAX_BODY) throw new ActionError("chatErrTooLong");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_edit_message", { p_id: id, p_body: body });
  if (error || !data) throw dbError(error?.message);
  return data as ChatMessage;
}

/**
 * Удалить: своё или (админ) чужое, 3 часа. БЕЗ биллинг-гейта (§ 10). Файлы
 * сообщения уходят из бакета сразу — удалённое не открыть по сохранённой ссылке.
 */
export async function deleteChatMessage(id: string): Promise<{ ok: true }> {
  await requireChatAccess();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_delete_message", { p_id: id });
  if (error) throw dbError(error.message);
  await removeChatObjects(((data as string[] | null) ?? []).filter((p) => typeof p === "string"));
  return { ok: true };
}

/**
 * Стереть сообщения человека в этой компании (ст. 17 DSGVO) — для аккаунта без
 * карточки сотрудника (офис, внешний бухгалтер). Карточку стирает
 * `deleteEmployeeData`, и она зовёт то же самое. Только админ; без биллинг-гейта.
 */
export async function eraseChatUser(userId: string): Promise<{ ok: true }> {
  const session = await requireChatAccess();
  // Админ КОМПАНИИ по членству — как `chat_admin_company_ids` в базе; сессия
  // поддержки сюда не пускает (стирание решает фирма).
  const m = session.membership;
  if (!m || !(m.is_owner || m.module_access?.admin === "edit")) throw new ActionError("errNoRightsHere");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_erase_user", { p_company: session.company.id, p_user: userId });
  if (error) throw dbError(error.message);
  await removeChatObjects(((data as string[] | null) ?? []).filter((p) => typeof p === "string"));
  return { ok: true };
}

/**
 * Человек убрал неотправленное вложение крестиком. Только своё и только то, на
 * что не ссылается ни одно сообщение. Без биллинг-гейта: это уборка, как
 * `discardDirectUpload` (190).
 */
export async function discardChatUpload(path: string): Promise<{ ok: true }> {
  const session = await requireChatAccess();
  if (!isOwnChatPath(path, session.company.id, session.userId)) throw new ActionError("errNoRightsHere");
  const admin = adminClient();
  const { data: ref, error } = await admin
    .from("company_chat_attachments")
    .select("id")
    .eq("storage_path", path)
    .limit(1)
    .maybeSingle();
  if (error) throw new ActionError("error");
  if (!ref) await removeChatObjects([path]);
  return { ok: true };
}

/**
 * Реакция на сообщение: поставить или снять. Эмодзи — одна графема, как её
 * набрала клавиатура устройства (без нормализации). Запись — значит `canWrite`.
 */
export async function toggleChatReaction(messageId: string, emoji: string): Promise<{ added: boolean }> {
  const session = await requireChatAccess();
  if (!canWrite(session)) throw new ActionError("chatReadOnly");
  if (!isReactionEmoji(emoji)) throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("chat_toggle_reaction", { p_message_id: messageId, p_emoji: emoji.trim() });
  if (error) throw dbError(error.message);
  return { added: Boolean(data) };
}
