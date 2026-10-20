"use server";

// Жалоба на сообщение и личное «скрыть человека» в чате фирмы (274; App Review
// 1.2). Спек: docs/superpowers/specs/2026-10-20-chat-report-mute-design.md § 5, § 7.
//
// Гард — тот же, что у чата (`requireChatAccess`), плюс: хост в сессии
// поддержки не жалуется и не скрывает (жалоба платформе на платформу), в
// публичном демо обоих действий нет (`assertNotDemo`). Биллинг-гейта нет: это
// защита человека, а не запись данных фирмы.
//
// Снимок текста, имена, проверку «живое чужое сообщение этой компании» делает
// база (триггер `chat_reports_fill_snapshot`); клиент пишет только пять колонок.
// Письмо владельцу — служебным ключом и после ответа (`after`): его отказ
// действие не роняет.
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { assertNotDemo } from "@/lib/auth/session";
import { requireChatAccess, type ChatSession } from "@/lib/chat/access-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { ActionError } from "./action-error";
import { chatErrorCode, type ChatRole } from "@/lib/chat/rules";
import { canMuteAuthor, canReportMessage, REPORT_COMMENT_MAX, REPORT_DAILY_LIMIT, REPORT_REASONS } from "@/lib/chat/moderation";
import { chatReportEmail } from "@/lib/email/chat-report";
import { sendEmail } from "@/lib/email/send";
import { emailsByUserIds } from "@/lib/auth/user-emails";
import { adminUrl } from "@/lib/auth/admin-host";
import { siteUrl } from "@/lib/site";
import type { ChatReport, ChatReportReason } from "@/types/database";

/** Платформа шлёт не больше стольких писем о жалобах в час — сверх только кабинет. */
const EMAILS_PER_HOUR = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

type Db = Awaited<ReturnType<typeof createClient>>;
type DirectoryMember = { id: string; name: string; role?: ChatRole };

/** Гард чата + ни хоста поддержки, ни демо. */
async function requireModeration(): Promise<ChatSession> {
  const session = await requireChatAccess();
  if (session.observerMode && session.supportMode) throw new ActionError("errNoRightsHere");
  assertNotDemo(session);
  return session;
}

function dbError(error: { message?: string | null } | null | undefined): ActionError {
  const code = chatErrorCode(error?.message);
  if (code === "forbidden") return new ActionError("errNoRightsHere");
  if (code === "not_found") return new ActionError("errRecordGone");
  console.error("[chat-moderation]", error?.message);
  return new ActionError("error");
}

const UUID_RE = /^[0-9a-f-]{36}$/i;

function isId(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/** Лента и профиль показывают скрытое — обновить оба после записи. */
function revalidateChat(): void {
  revalidatePath("/chat");
  revalidatePath("/settings/profile");
}

/**
 * Кто этот человек в чате компании: участник (с ролью), хост поддержки или
 * бывший участник, писавший сюда. Не найден нигде — null.
 */
async function chatPerson(
  supabase: Db,
  companyId: string,
  userId: string,
): Promise<{ name: string; role: ChatRole | undefined } | null> {
  const { data, error } = await supabase.rpc("chat_directory", { p_company: companyId });
  if (error) throw dbError(error);
  const members = ((data as { members?: DirectoryMember[] } | null)?.members ?? []) as DirectoryMember[];
  const m = members.find((x) => x.id === userId);
  if (m) return { name: m.name ?? "", role: m.role ?? null };
  // Не участник: бывший участник или хост поддержки — оба только среди авторов.
  const res = await supabase.rpc("chat_author_names", { p_company: companyId, p_ids: [userId] });
  if (res.error) throw dbError(res.error);
  const row = ((res.data ?? []) as { id: string; full_name: string; is_support: boolean }[]).find((r) => r.id === userId);
  if (!row) return null;
  return { name: row.full_name ?? "", role: row.is_support ? "support" : null };
}

export async function reportChatMessage(input: {
  messageId: string;
  reason: ChatReportReason;
  comment?: string;
}): Promise<{ ok: true }> {
  const session = await requireModeration();
  const messageId = input?.messageId;
  const reason = input?.reason;
  if (!isId(messageId) || !(REPORT_REASONS as readonly string[]).includes(reason)) {
    throw new ActionError("errValueUnsupported");
  }
  const comment = typeof input.comment === "string" ? input.comment.trim() : "";
  // В кодовых точках, как `char_length` в проверке таблицы.
  if (Array.from(comment).length > REPORT_COMMENT_MAX) throw new ActionError("errValueUnsupported");

  const companyId = session.company.id;
  const userId = session.userId;
  const supabase = await createClient();
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const [msgRes, todayRes] = await Promise.all([
    supabase
      .from("company_chat_messages")
      .select("id, author_id, deleted_at")
      .eq("id", messageId)
      .eq("organization_id", companyId)
      .maybeSingle(),
    supabase
      .from("company_chat_reports")
      .select("id", { count: "exact", head: true })
      .eq("reporter_id", userId)
      .gte("created_at", since),
  ]);
  if (msgRes.error) throw dbError(msgRes.error);
  const msg = msgRes.data as { id: string; author_id: string | null; deleted_at: string | null } | null;
  if (!msg) throw new ActionError("errRecordGone");
  const author = msg.author_id ? await chatPerson(supabase, companyId, msg.author_id) : null;
  const ctx = { userId, isSupport: false, isDemo: false, authorRole: author?.role };
  if (!canReportMessage(msg, ctx)) throw new ActionError("errNoRightsHere");
  if (todayRes.error) throw dbError(todayRes.error);
  if ((todayRes.count ?? 0) >= REPORT_DAILY_LIMIT) throw new ActionError("chatReportLimit");

  const { data, error } = await supabase
    .from("company_chat_reports")
    .insert({
      organization_id: companyId,
      message_id: messageId,
      reporter_id: userId,
      reason,
      comment: comment || null,
    })
    .select("id");
  if (error?.code === "23505") {
    // Повтор по тому же сообщению — та же жалоба: снова скрыть у себя, письма нет.
    const upd = await supabase
      .from("company_chat_reports")
      .update({ hidden: true })
      .eq("organization_id", companyId)
      .eq("message_id", messageId)
      .eq("reporter_id", userId)
      .select("id");
    if (upd.error) throw dbError(upd.error);
    if (!upd.data?.length) throw new ActionError("errRecordGone");
    revalidateChat();
    return { ok: true };
  }
  if (error) throw dbError(error);
  const reportId = (data as { id: string }[] | null)?.[0]?.id;
  if (reportId) {
    after(() =>
      emailPlatform(reportId, companyId, userId).catch((e) =>
        console.error("[chat-report] email failed:", e instanceof Error ? e.message : e),
      ),
    );
  }
  revalidatePath("/platform");
  revalidateChat();
  return { ok: true };
}

/**
 * Письмо владельцу (§ 7): не из демо-фирмы и не больше 10 в час на платформу.
 *
 * Служебный (admin) клиент внутри пользовательского действия — осознанное
 * исключение из правила «admin только после requirePlatform»: функция ничего
 * не возвращает вызывающему, читает только жалобу его же фирмы, саму фирму и
 * часовой счётчик писем.
 */
async function emailPlatform(reportId: string, companyId: string, reporterId: string): Promise<void> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - HOUR_MS).toISOString();
  const [rowRes, hourRes, orgRes] = await Promise.all([
    admin
      .from("company_chat_reports")
      .select("id, author_id, author_name, reporter_name, body_snapshot, reason, comment, created_at")
      .eq("id", reportId)
      .maybeSingle(),
    admin
      .from("company_chat_reports")
      .select("id", { count: "exact", head: true })
      .gt("created_at", since)
      .neq("id", reportId),
    admin.from("organizations").select("name, is_demo, timezone").eq("id", companyId).maybeSingle(),
  ]);
  if (rowRes.error || orgRes.error || hourRes.error) {
    throw new Error(rowRes.error?.message ?? orgRes.error?.message ?? hourRes.error?.message);
  }
  const org = orgRes.data as { name: string; is_demo: boolean | null; timezone: string | null } | null;
  const row = rowRes.data as Pick<
    ChatReport,
    "id" | "author_id" | "author_name" | "reporter_name" | "body_snapshot" | "reason" | "comment" | "created_at"
  > | null;
  if (!org || !row || org.is_demo) return;
  if ((hourRes.count ?? 0) >= EMAILS_PER_HOUR) return;

  const emails = await emailsByUserIds(admin, [reporterId, row.author_id ?? ""].filter(Boolean));
  const { subject, html } = chatReportEmail({
    companyName: org.name,
    createdAt: row.created_at,
    timezone: org.timezone ?? "Europe/Berlin",
    reason: row.reason,
    comment: row.comment,
    snapshot: row.body_snapshot,
    reporter: { name: row.reporter_name, email: emails.get(reporterId)?.email ?? null },
    author: { name: row.author_name, email: row.author_id ? (emails.get(row.author_id)?.email ?? null) : null },
    cabinetUrl: adminUrl("/platform#chat-reports") ?? `${siteUrl}/platform#chat-reports`,
  });
  const ok = await sendEmail(process.env.PLATFORM_ALERT_EMAIL || "admin@kepwise.de", subject, html);
  if (!ok) console.error("[chat-report] email not sent (no key or provider refused):", reportId);
}

/** «Показать снова»: своя жалоба остаётся, сообщение снова в ленте. */
export async function unhideReportedMessage(messageId: string): Promise<{ ok: true }> {
  const session = await requireModeration();
  if (!isId(messageId)) throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_chat_reports")
    .update({ hidden: false })
    .eq("organization_id", session.company.id)
    .eq("message_id", messageId)
    .eq("reporter_id", session.userId)
    .select("id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("errRecordGone");
  revalidateChat();
  return { ok: true };
}

/** Скрыть человека у себя. Себя, владельца, админа фирмы и хоста поддержки — нельзя. */
export async function muteChatUser(mutedUserId: string): Promise<{ ok: true }> {
  const session = await requireModeration();
  if (!isId(mutedUserId)) throw new ActionError("errValueUnsupported");
  if (mutedUserId === session.userId) throw new ActionError("errNoRightsHere");
  const companyId = session.company.id;
  const supabase = await createClient();
  const person = await chatPerson(supabase, companyId, mutedUserId);
  if (!person) throw new ActionError("errRecordGone");
  const ctx = { userId: session.userId, isSupport: false, isDemo: false, authorRole: person.role };
  if (!canMuteAuthor({ author_id: mutedUserId, deleted_at: null }, ctx)) throw new ActionError("errNoRightsHere");
  const { error } = await supabase.from("company_chat_mutes").insert({
    organization_id: companyId,
    user_id: session.userId,
    muted_user_id: mutedUserId,
    // Имя — до 200 графем (как подпись в профиле), в кодовых точках.
    muted_name: Array.from(person.name ?? "").slice(0, 200).join(""),
  });
  // Уже скрыт — цель достигнута.
  if (error && error.code !== "23505") throw dbError(error);
  revalidateChat();
  return { ok: true };
}

export async function unmuteChatUser(mutedUserId: string): Promise<{ ok: true }> {
  const session = await requireModeration();
  if (!isId(mutedUserId)) throw new ActionError("errValueUnsupported");
  const supabase = await createClient();
  // `.select` — отличить «удалил» от «политика отказала» (ноль строк без ошибки).
  const { data, error } = await supabase
    .from("company_chat_mutes")
    .delete()
    .eq("organization_id", session.company.id)
    .eq("user_id", session.userId)
    .eq("muted_user_id", mutedUserId)
    .select("muted_user_id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("errRecordGone");
  revalidateChat();
  return { ok: true };
}

/** Для профиля: кого скрыл и какие сообщения спрятал жалобой. */
export async function listChatModeration(): Promise<{
  muted: { userId: string; name: string }[];
  hidden: { messageId: string; authorName: string; createdAt: string; excerpt: string }[];
}> {
  const session = await requireModeration();
  const companyId = session.company.id;
  const supabase = await createClient();
  const [mutes, hidden] = await Promise.all([
    readAll<{ muted_user_id: string; muted_name: string }>((from, to) =>
      supabase
        .from("company_chat_mutes")
        .select("muted_user_id, muted_name")
        .eq("organization_id", companyId)
        .eq("user_id", session.userId)
        .order("created_at", { ascending: false })
        .order("muted_user_id")
        .range(from, to),
    ),
    // Снимок текста пожаловавшемуся не выдаётся: выдержка (80 знаков) — функцией.
    readAll<{ message_id: string; author_name: string | null; created_at: string; excerpt: string | null }>(
      (from, to) =>
        supabase
          .rpc("chat_my_hidden_reports", { p_company: companyId })
          .order("created_at", { ascending: false })
          .order("message_id")
          .range(from, to),
    ),
  ]);
  if (mutes.error) throw dbError(mutes.error);
  if (hidden.error) throw dbError(hidden.error);
  return {
    muted: mutes.data.map((m) => ({ userId: m.muted_user_id, name: m.muted_name ?? "" })),
    hidden: hidden.data.map((h) => ({
      messageId: h.message_id,
      authorName: h.author_name ?? "",
      createdAt: h.created_at,
      excerpt: h.excerpt ?? "",
    })),
  };
}
