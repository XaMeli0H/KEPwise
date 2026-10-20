// Рассылка push по новому сообщению чата (203, этап 2; спек § 12 и ответы
// владельца 28.09). Зовётся из `sendChatMessage` через `after()` из
// `next/server`: ответ человеку рассылку не ждёт.
//
//  * Получатели — действующие участники компании В МОМЕНТ рассылки (Р5):
//    уволенный и отключённый push не получат, даже если подписка ещё жива.
//    Кроме автора, `muted`, читающих сейчас (`viewing_at` моложе 45 с) и тех, у
//    кого серия уже отмечена push (повтор — не раньше 15 минут, Р13), и тех, кто
//    скрыл автора у себя (274). Правила —
//    `push-rules.ts`; здесь только данные и отправка.
//  * Отметка `last_push_at` ставится ДО отправки сравнением-и-записью
//    (`chat_push_claim`): два сообщения подряд в двух функциях Vercel не дадут
//    двух push одному человеку.
//  * Текст (В5): «Имя: первые 40 знаков…» на языке получателя, заголовок —
//    «KEPwise · фирма»; вложение без текста — «📷 фото» / «📎 файл»; хост, не
//    член фирмы, — «Поддержка KEPwise». Больше в payload ничего нет.
//  * Доставка — общая с напоминаниями (`deliverPush`): web-push и iPhone (APNs),
//    что делать с мёртвой или отказавшей подпиской, решает она.
//  * Нет ни ключей VAPID, ни APNs — выходим молча (одна строка в лог на процесс).
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { deliverPush, isDeliverable, pushChannels, SUB_COLUMNS, type PushPayload, type SubRow } from "@/lib/push/send-server";
import { buildChatPushPayload, pickPushRecipients, pushTopic, type PushReadState } from "./push-rules";

export interface ChatNotifyInput {
  companyId: string;
  messageId: string;
  authorId: string;
}

/** Сколько push-сервис держит недоставленное (телефон без сети): 6 часов. */
const PUSH_TTL_S = 6 * 60 * 60;
/** Потолок выборок: компания больше не бывает, а PostgREST молча режет на 1000. */
const MAX_ROWS = 1000;

export async function notifyChatMessage(input: ChatNotifyInput): Promise<void> {
  const channels = pushChannels();
  if (!channels.vapid && !channels.apns) return;
  const admin = createAdminClient();
  const { companyId, messageId } = input;

  const [msgRes, orgRes] = await Promise.all([
    admin
      .from("company_chat_messages")
      .select("id, organization_id, author_id, body, deleted_at, created_at, company_chat_attachments(kind)")
      .eq("id", messageId)
      .maybeSingle(),
    admin.from("organizations").select("id, name, parent_id, is_demo").or(`id.eq.${companyId},parent_id.eq.${companyId}`).limit(MAX_ROWS),
  ]);
  if (msgRes.error) throw new Error(`push_message: ${msgRes.error.message}`);
  if (orgRes.error) throw new Error(`push_orgs: ${orgRes.error.message}`);
  const msg = msgRes.data as {
    organization_id: string;
    author_id: string | null;
    body: string | null;
    deleted_at: string | null;
    created_at: string;
    company_chat_attachments: { kind: string }[] | null;
  } | null;
  // Сообщение уже удалили (или чужая компания) — слать нечего.
  if (!msg || msg.deleted_at || msg.organization_id !== companyId) return;
  const orgs = (orgRes.data ?? []) as { id: string; name: string; parent_id: string | null; is_demo?: boolean }[];
  const company = orgs.find((o) => o.id === companyId && o.parent_id === null);
  if (!company) return;
  // Публичное демо (212): push там выключен целиком — аккаунт посетителя общий,
  // уведомление о чужом сообщении ушло бы на телефон случайного человека.
  if (company.is_demo) return;
  const authorId = msg.author_id ?? input.authorId;

  const [membersRes, authorRes, mutesRes] = await Promise.all([
    admin
      .from("organization_members")
      .select("user_id")
      .in("organization_id", orgs.map((o) => o.id))
      .eq("is_active", true)
      .limit(MAX_ROWS),
    admin.from("profiles").select("full_name").eq("id", authorId).maybeSingle(),
    // Кто скрыл автора у себя (274) — им push о его сообщении не идёт.
    admin
      .from("company_chat_mutes")
      .select("user_id")
      .eq("organization_id", companyId)
      .eq("muted_user_id", authorId)
      .limit(MAX_ROWS),
  ]);
  if (membersRes.error) throw new Error(`push_members: ${membersRes.error.message}`);
  if (mutesRes.error) throw new Error(`push_mutes: ${mutesRes.error.message}`);
  const mutedBy = new Set(((mutesRes.data ?? []) as { user_id: string }[]).map((m) => m.user_id));
  const memberIds = [...new Set(((membersRes.data ?? []) as { user_id: string }[]).map((m) => m.user_id))];
  // Писать, не будучи участником, может только хост в сессии поддержки.
  const isSupport = !memberIds.includes(authorId);
  const candidates = memberIds.filter((id) => id !== authorId);
  if (!candidates.length) return;

  const subsRes = await admin
    .from("push_subscriptions")
    .select(SUB_COLUMNS)
    .in("user_id", candidates)
    .limit(MAX_ROWS);
  if (subsRes.error) throw new Error(`push_subscriptions: ${subsRes.error.message}`);
  const subs = (subsRes.data ?? []) as SubRow[];
  // Устройство, по которому при нынешних ключах можно отправить: web — только на
  // адрес push-сервиса, iPhone — только при ключе APNs.
  const withDevice = [...new Set(subs.filter((s) => isDeliverable(s, channels)).map((s) => s.user_id))];
  if (!withDevice.length) return;

  const [readsRes, profilesRes] = await Promise.all([
    admin
      .from("company_chat_reads")
      .select("user_id, muted, last_push_at, last_read_message_at, viewing_at")
      .eq("organization_id", companyId)
      .in("user_id", withDevice)
      .limit(MAX_ROWS),
    admin.from("profiles").select("id, locale").in("id", withDevice).limit(MAX_ROWS),
  ]);
  if (readsRes.error) throw new Error(`push_reads: ${readsRes.error.message}`);
  const reads = new Map<string, PushReadState>(
    ((readsRes.data ?? []) as (PushReadState & { user_id: string })[]).map((r) => [r.user_id, r]),
  );
  const localeOf = new Map(
    ((profilesRes.data ?? []) as { id: string; locale: string | null }[]).map((p) => [p.id, p.locale]),
  );

  const recipients = pickPushRecipients({
    memberIds: withDevice,
    authorId,
    reads,
    messageAt: msg.created_at,
    now: Date.now(),
    mutedBy,
  });
  if (!recipients.length) return;

  // Занять push для каждого: прежнее значение должно совпасть с увиденным.
  const claimed: string[] = [];
  await Promise.all(
    recipients.map(async (userId) => {
      const { data, error } = await admin.rpc("chat_push_claim", {
        p_company: companyId,
        p_user: userId,
        p_prev: reads.get(userId)?.last_push_at ?? null,
        p_at: msg.created_at,
      });
      if (error) console.error("[push] claim failed:", error.message);
      else if (data === true) claimed.push(userId);
    }),
  );
  if (!claimed.length) return;

  const senderName = ((authorRes.data as { full_name: string | null } | null)?.full_name ?? "").trim();
  const kinds = (msg.company_chat_attachments ?? []).map((a) => a.kind);
  const claimedSet = new Set(claimed);
  const payloadFor = (userId: string): PushPayload => {
    const locale = resolveLocale(localeOf.get(userId));
    return buildChatPushPayload({
      companyId,
      companyName: company.name,
      senderName,
      isSupport,
      body: msg.body,
      attachmentKinds: kinds,
      labels: {
        support: t(locale, "chatSupportBadge"),
        photo: t(locale, "chatPushPhoto"),
        file: t(locale, "chatPushFile"),
        someone: t(locale, "chatPushSomeone"),
      },
    });
  };
  await deliverPush(
    subs.filter((s) => claimedSet.has(s.user_id)),
    payloadFor,
    { topic: pushTopic(companyId), urgency: "high", ttlSeconds: PUSH_TTL_S, priority: 10 },
  );
}
