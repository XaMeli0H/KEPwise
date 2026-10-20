import { redirect } from "next/navigation";
import { canWrite, getSessionContext, isDemoSession } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { CHAT_BUCKET, CHAT_PAGE_SIZE, avatarVersion, memberDisplayName } from "@/lib/chat/rules";
import { chatAvatarRows } from "@/lib/chat/avatars-server";
import { readChatModeration } from "@/lib/chat/moderation-server";
import { CHAT_MESSAGE_SELECT, type ChatDirectory, type ChatFeedMessage } from "@/lib/chat/feed";
import { ChatScreen } from "@/components/chat/chat-screen";
import { AppIcon } from "@/components/ui/app-icon";
import { ChatCompanySwitch } from "@/components/chat/chat-push";
import { pushPublicKey } from "@/lib/push/vapid-server";
import { apnsConfig } from "@/lib/push/apns-server";

// Чат фирмы (202; спек docs/superpowers/specs/2026-09-28-company-chat-design.md).
// Один чат на компанию: все локации вместе, все с действующим аккаунтом. Права
// модуля нет — чат для всех участников (решение 2).
//
// Сервер отдаёт только первую страницу (50 сообщений одним запросом с
// вложениями) и одну пачку подписанных ссылок на фото. Остальное — старые
// страницы, живые события, «прочитано» — браузер берёт сам под RLS, мимо Vercel.
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ company?: string | string[] }> }) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  if (!session.organization) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  // Тап по push (203) несёт `?company=<id>`. У человека в двух фирмах push
  // другой фирмы открывает ЕЁ чат: фирма переключается, и плашка говорит «Ты в
  // фирме B» (Р6) — молча оставить его в фирме A значило бы искать сообщение не
  // там. Фирма не из его списка (ушёл из неё) — просто чат текущей.
  const wanted = (await searchParams).company;
  const wantedId = typeof wanted === "string" ? wanted : null;
  const currentCompanyId = session.company?.id ?? session.organization.id;
  if (wantedId && wantedId !== currentCompanyId && !session.observerMode) {
    const target = session.companies.find((c) => c.id === wantedId);
    if (target) return <ChatCompanySwitch companyId={target.id} name={target.name} />;
  }

  // Поддержка KEPwise (решение владельца 28.09): хост читает и пишет в чат
  // фирмы только в активной сессии поддержки. Без неё база отдала бы ноль
  // строк, и пустой чат выглядел бы «сообщений нет» — объясняем словами.
  const isSupport = !session.membership && session.observerMode && session.supportMode;
  if (!session.membership && !isSupport) {
    return (
      <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <AppIcon name="lock" className="size-7" />
        </div>
        <p className="text-sm text-muted-foreground">{t(locale, "chatProviderClosed")}</p>
      </div>
    );
  }

  const companyId = session.company?.id ?? session.organization.id;
  const companyName = session.company?.name ?? session.organization.name;
  const isChatAdmin = Boolean(session.membership?.is_owner || session.membership?.module_access?.admin === "edit");
  const supabase = await createClient();

  // Каждый заход поддержки в чат фирмы — в журнал доступа (прозрачность, ст. 5
  // DSGVO): его видит и сама фирма в «Настройках». Не записали — не показываем.
  // Пишем на локацию сеанса поддержки, а не на головную: «Настройки» читают журнал
  // активной локации, и админ депо иначе не видел ни одного захода (проверка стыков
  // 28.09). Причину не пишем — её роль играет само действие «chat_read».
  if (isSupport) {
    const { error: logErr } = await supabase.from("platform_access_log").insert({
      admin_user_id: session.userId,
      organization_id: session.organization.id,
      action: "chat_read",
    });
    if (logErr) throw new Error(`chat_access_log_failed: ${logErr.message}`);
  }

  // Одна волна: лента, участники, своя отметка «прочитано», «горизонт» ✓✓ и
  // что человек скрыл у себя (274). У хоста поддержки своих скрытий нет.
  const [feedRes, dirRes, readRes, horizonRes, moderation] = await Promise.all([
    supabase
      .from("company_chat_messages")
      .select(CHAT_MESSAGE_SELECT)
      .eq("organization_id", companyId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(CHAT_PAGE_SIZE + 1),
    supabase.rpc("chat_directory", { p_company: companyId }),
    supabase
      .from("company_chat_reads")
      .select("last_read_message_at, muted")
      .eq("organization_id", companyId)
      .eq("user_id", session.userId)
      .maybeSingle(),
    supabase.rpc("chat_read_horizon", { p_company: companyId }),
    isSupport
      ? Promise.resolve({ mutedAuthors: [] as string[], hiddenMessages: [] as string[] })
      : readChatModeration(supabase, companyId, session.userId),
  ]);
  if (feedRes.error) throw new Error(`chat_feed_unavailable: ${feedRes.error.message}`);

  const rows = (feedRes.data ?? []) as unknown as ChatFeedMessage[];
  const hasMore = rows.length > CHAT_PAGE_SIZE;
  const initial = rows.slice(0, CHAT_PAGE_SIZE).reverse();
  const rawDirectory: ChatDirectory = (dirRes.data as ChatDirectory | null) ?? { members: [], locations: [] };
  // Владелец без имени — названием фирмы (memberDisplayName): и в ленте, и в
  // «Участниках», и в «Gerade online» имя берётся из этого справочника.
  const directory: ChatDirectory = {
    ...rawDirectory,
    members: rawDirectory.members.map((m) => ({ ...m, name: memberDisplayName(m.name, m.role, companyName) })),
  };

  // Вторая волна — от первой: подписанные ссылки на фото этой страницы и (у
  // админа) сколько сотрудников компании без аккаунта чат не видят (Р2).
  const imagePaths = initial.flatMap((m) =>
    (m.company_chat_attachments ?? []).filter((a) => a.kind === "image").map((a) => a.storage_path),
  );
  const locationIds = directory.locations.map((l) => l.id);
  // Авторы не из справочника (поддержка KEPwise, ушедшие) — тоже здесь, в той же
  // волне: иначе браузер дозапрашивал их после показа, и первую секунду вместо
  // имени стояло «—», а сообщения поддержки были без своей плашки (28.09).
  const memberIds = new Set(directory.members.map((m) => m.id));
  const strangers = [
    ...new Set(initial.map((m) => m.author_id).filter((id): id is string => Boolean(id) && !memberIds.has(id!))),
  ];
  // Фото участников — из их карточек сотрудников (17.10), той же волной.
  const [signedRes, noAccountRes, authorsRes, avatarRows] = await Promise.all([
    imagePaths.length
      ? supabase.storage.from(CHAT_BUCKET).createSignedUrls(imagePaths, 3600)
      : Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[] }),
    isChatAdmin && locationIds.length
      ? supabase
          .from("employees")
          .select("id", { count: "exact", head: true })
          .in("organization_id", locationIds)
          .is("user_id", null)
          .is("archived_at", null)
      : Promise.resolve({ count: null as number | null }),
    strangers.length
      ? supabase.rpc("chat_author_names", { p_company: companyId, p_ids: strangers })
      : Promise.resolve({ data: [] as unknown }),
    chatAvatarRows(session.organization, [...memberIds]),
  ]);
  const avatars: Record<string, string> = {};
  for (const [id, r] of avatarRows) avatars[id] = avatarVersion(r.photoPath);
  const authors = ((authorsRes.data ?? []) as { id: string; full_name: string; is_support: boolean }[]).map((r) => ({
    id: r.id,
    name: r.full_name,
    support: r.is_support,
  }));
  const imageUrls: Record<string, string> = {};
  for (const s of signedRes.data ?? []) if (s.path && s.signedUrl) imageUrls[s.path] = s.signedUrl;

  return (
    <ChatScreen
      companyId={companyId}
      companyName={companyName}
      userId={session.userId}
      isAdmin={isChatAdmin}
      canWrite={canWrite(session)}
      timezone={session.organization.timezone ?? "Europe/Berlin"}
      initial={initial}
      hasMore={hasMore}
      imageUrls={imageUrls}
      initialAuthors={authors}
      directory={directory}
      avatars={avatars}
      lastReadAt={(readRes.data as { last_read_message_at: string | null } | null)?.last_read_message_at ?? null}
      horizon={(horizonRes.data as string | null) ?? null}
      noAccountCount={"count" in noAccountRes ? (noAccountRes.count ?? null) : null}
      isSupport={Boolean(isSupport)}
      muted={Boolean((readRes.data as { muted?: boolean } | null)?.muted)}
      pushKey={isDemoSession(session) ? null : pushPublicKey()}
      nativePush={!isDemoSession(session) && apnsConfig() !== null}
      moderation={moderation}
      isDemo={isDemoSession(session)}
    />
  );
}
