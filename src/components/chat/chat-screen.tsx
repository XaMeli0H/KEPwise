"use client";

// Экран чата фирмы (202; спек § 13.2). Mobile-first, 390 px: лента с
// разделителями дней, свои справа, ✓/✓✓, «изменено», надгробия; поле ввода со
// скрепкой (фото сжимается на телефоне, любой файл до 15 МБ — прямой загрузкой);
// меню сообщения долгим нажатием или «⋯»; прокрутка вверх догружает старое;
// «Новые сообщения» над первым непрочитанным; кнопка «к последним».
//
// Чтение — браузерным клиентом под RLS; запись — действиями (`actions/chat.ts`).
// Живые события — приватный канал Realtime (`live-client.ts`); не поднялся —
// дешёвый дозапрос раз в 20 с, пока вкладка на экране (тоже мимо Vercel).
import { storageDownloadName } from "@/lib/export/file-name";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "@/components/ui/app-icon";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatTime } from "@/lib/i18n/datetime";
import { useKeyboardInset } from "@/lib/hooks/use-keyboard-inset";
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { depotLabel } from "@/lib/auth/active-org";
import { ChatPushCard, ChatSwitchedBanner, useChatViewingPulse } from "./chat-push";
import { ReportSheet } from "./report-sheet";
import { muteChatUser } from "@/lib/actions/chat-moderation";
import { applyModeration, canMuteAuthor, canReportMessage } from "@/lib/chat/moderation";
import {
  deleteChatMessage,
  discardChatUpload,
  editChatMessage,
  eraseChatUser,
  sendChatMessage,
  toggleChatReaction,
  type ChatAttachmentInput,
} from "@/lib/actions/chat";
import {
  CHAT_BUCKET,
  CHAT_MAX_ATTACHMENTS,
  CHAT_MAX_BODY,
  CHAT_PAGE_SIZE,
  buildFeed,
  catchUpPlan,
  canDeleteMessage,
  canEditMessage,
  chatToday,
  dayLabel,
  firstUnread,
  mergeMessages,
  readMark,
  tombstoneKey,
  chatAvatarSrc,
  onlineCount,
  onlineList,
  roleBadgeKey,
  type ChatMessageLite,
  type ChatRole,
  type OnlineEntry,
} from "@/lib/chat/rules";
import {
  CHAT_STORED_TYPE,
  chatAttachmentKind,
  chatFolder,
  chatObjectName,
  checkChatFile,
  formatBytes,
  type ChatAttachmentKind,
} from "@/lib/chat/attachments";
import { fetchLatest, fetchMessage, fetchOlder, fetchSince, type ChatDirectory, type ChatFeedMessage } from "@/lib/chat/feed";
import {
  chatClient,
  clearUnread,
  presenceSnapshot,
  subscribeChat,
  subscribePresence,
  type PresenceSnapshot,
} from "@/lib/chat/live-client";
import { onUserResume, userIsActive } from "@/lib/activity/user-input";
import { QUICK_REACTIONS, emojiOnlyCount, firstEmoji, graphemeCount, summarizeReactions } from "@/lib/chat/emoji";
import { gestureStart, openSigned, openSignedAfter } from "@/lib/download/client";
import { wantsInPageViewer } from "@/lib/viewer/where";

interface Upload {
  key: string;
  kind: ChatAttachmentKind;
  name: string;
  size: number;
  status: "uploading" | "done" | "error";
  path?: string;
  width?: number;
  height?: number;
  preview?: string;
}

interface Outgoing {
  clientId: string;
  body: string;
  uploads: Upload[];
  status: "sending" | "failed";
  error?: string;
  createdAt: string;
}

const noopSubscribe = () => () => {};
/** Подписки нет: устройство за сессию не меняется, нужен лишь серверный снимок до гидратации. */
const subscribeNever = () => () => {};

const EMPTY_ONLINE: PresenceSnapshot = { online: [], seen: {} };
const POLL_MS = 20_000;
const NO_AVATARS: Record<string, string> = {};

/**
 * Открывается ли меню сообщения. Жалоба (274) — тоже повод: в `read_only` фирме
 * без неё долгое нажатие на чужое сообщение не давало бы ничего.
 */
export function menuEnabled(
  m: ChatMessageLite,
  ctx: { canWrite: boolean; userId: string; isAdmin: boolean; now: number; canReport: boolean },
): boolean {
  return (
    (ctx.canWrite && !m.deleted_at) ||
    (ctx.canWrite && canEditMessage(m, ctx.userId, ctx.now)) ||
    canDeleteMessage(m, ctx.userId, ctx.isAdmin, ctx.now) ||
    ctx.canReport
  );
}

export function ChatScreen(props: {
  companyId: string;
  companyName: string;
  userId: string;
  isAdmin: boolean;
  canWrite: boolean;
  timezone: string;
  initial: ChatFeedMessage[];
  /** Авторы первой страницы не из справочника (поддержка, ушедшие) — с сервера. */
  initialAuthors?: { id: string; name: string; support: boolean }[];
  hasMore: boolean;
  imageUrls: Record<string, string>;
  directory: ChatDirectory;
  /** Фото участников из карточек сотрудников: id аккаунта → версия фото (17.10). */
  avatars?: Record<string, string>;
  lastReadAt: string | null;
  horizon: string | null;
  noAccountCount: number | null;
  /** Хост KEPwise в сессии поддержки: читает и пишет, но не участник («в сети» не отмечается). */
  isSupport?: boolean;
  /**
   * Push (203): уведомления чата этой фирмы выключены у человека (на всех его
   * устройствах). Выключатель — только в «Настройках» (решение владельца 28.09);
   * здесь лишь не предлагаем карточку включения.
   */
  muted?: boolean;
  /** Публичный ключ VAPID; null — push на сервере не настроен, кнопок нет. */
  pushKey?: string | null;
  /** APNs на сервере включён — push в приложении KEPwise на iPhone. */
  nativePush?: boolean;
  /** Что человек скрыл у себя (274): авторы под мьютом и сообщения, спрятанные жалобой. */
  moderation: { mutedAuthors: string[]; hiddenMessages: string[] };
  /** Публичное демо: ни жалобы, ни «скрыть человека». */
  isDemo: boolean;
}) {
  const { companyId, userId, timezone, directory } = props;
  const avatars = props.avatars ?? NO_AVATARS;
  const router = useRouter();
  const { t, tf, tError, locale } = useI18n();
  const { confirm, dialog } = useConfirm();

  // Лента в состоянии — как пришла из базы; скрытое (мьют, своя жалоба) убирает
  // `applyModeration` на показе и в счётчиках. Фильтровать само состояние нельзя:
  // догрузка старых идёт от `messages[0]`, и страница целиком от скрытого
  // автора оставляла бы курсор на месте — прокрутка вверх крутилась бы впустую.
  const [messages, setMessages] = useState<ChatFeedMessage[]>(props.initial);
  const [mod, setMod] = useState(() => ({
    mutedAuthors: new Set(props.moderation.mutedAuthors),
    hiddenMessages: new Set(props.moderation.hiddenMessages),
  }));
  const modRef = useRef(mod);
  useEffect(() => {
    modRef.current = mod;
  }, [mod]);
  const [reportFor, setReportFor] = useState<ChatFeedMessage | null>(null);
  // Push (203): пульс «читает сейчас» — поддержке KEPwise не нужен (push ей не шлём).
  const pushOn = (Boolean(props.pushKey) || Boolean(props.nativePush)) && !props.isSupport;
  useChatViewingPulse(companyId, pushOn);
  const [hasMore, setHasMore] = useState(props.hasMore);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>(props.imageUrls);
  const [horizon, setHorizon] = useState<string | null>(props.horizon);
  // Авторы-хосты KEPwise (не члены фирмы) — из chat_author_names при чтении.
  const [supportIds, setSupportIds] = useState<Set<string>>(
    () => new Set((props.initialAuthors ?? []).filter((a) => a.support).map((a) => a.id)),
  );
  const [names, setNames] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries((props.initialAuthors ?? []).map((a) => [a.id, a.name])),
    ...Object.fromEntries(directory.members.map((m) => [m.id, m.name])),
  }));
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [connected, setConnected] = useState(true);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);
  const [menuFor, setMenuFor] = useState<ChatFeedMessage | null>(null);
  const [editing, setEditing] = useState<ChatFeedMessage | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const lightboxBackdrop = useBackdropDismiss(() => setLightbox(null));
  const [notice, setNotice] = useState<string | null>(null);
  // Текст тоста-успеха («Жалоба отправлена», «Скрыт»): он рисуется нейтрально,
  // остальные строки `notice` — ошибки.
  const [okNotice, setOkNotice] = useState<string | null>(null);
  const showOk = (text: string) => {
    setOkNotice(text);
    setNotice(text);
  };
  const [now, setNow] = useState(() => Date.now());

  // Разделитель «Новые сообщения» — один раз, на момент открытия: пока человек
  // читает, он стоит на месте, а не уезжает вслед за отметкой «прочитано».
  const [unreadAbove] = useState(() =>
    Boolean(
      props.hasMore &&
        props.lastReadAt &&
        props.initial.length &&
        Date.parse(props.lastReadAt) < Date.parse(props.initial[0].created_at),
    ),
  );
  const [firstUnreadId] = useState(() =>
    unreadAbove ? null : firstUnread(applyModeration(props.initial, mod), userId, props.lastReadAt),
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const prependAnchor = useRef<number | null>(null);
  const stickToBottom = useRef(true);

  const locations = useMemo(() => new Map(directory.locations.map((l) => [l.id, l])), [directory.locations]);
  const roles = useMemo(() => new Map(directory.members.map((m) => [m.id, m.role])), [directory.members]);
  const presenceRaw = useSyncExternalStore(subscribePresence, () => presenceSnapshot(companyId), () => EMPTY_ONLINE);
  // Сам человек в сети, раз чат у него открыт: не ждём, пока канал отметит, —
  // иначе первую секунду висело «В сети: 0» (28.09). Поддержка KEPwise в «В сети» не входит.
  const presence = useMemo(
    () =>
      props.isSupport || presenceRaw.online.includes(userId)
        ? presenceRaw
        : { ...presenceRaw, online: [...presenceRaw.online, userId] },
    [presenceRaw, props.isSupport, userId],
  );
  const [onlineOpen, setOnlineOpen] = useState(false);
  const multiLocation = directory.locations.length > 1;
  const today = chatToday(timezone, new Date(now));

  // Время идёт: окна правки/удаления в меню и «Сегодня/Вчера» — раз в минуту.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(id);
  }, [notice]);

  // ── Подписанные ссылки на фото и имена ушедших авторов ────────────────────
  const signImages = useCallback(async (list: ChatFeedMessage[]) => {
    const paths = list.flatMap((m) =>
      (m.company_chat_attachments ?? []).filter((a) => a.kind === "image").map((a) => a.storage_path),
    );
    if (!paths.length) return;
    const supabase = await chatClient();
    const { data } = await supabase.storage.from(CHAT_BUCKET).createSignedUrls(paths, 3600);
    const next: Record<string, string> = {};
    for (const s of data ?? []) if (s.path && s.signedUrl) next[s.path] = s.signedUrl;
    setImageUrls((cur) => ({ ...cur, ...next }));
  }, []);

  useEffect(() => {
    const unknown = [...new Set(messages.map((m) => m.author_id).filter((id): id is string => Boolean(id) && !(id! in names)))];
    if (!unknown.length) return;
    let cancelled = false;
    void (async () => {
      const supabase = await chatClient();
      const { data } = await supabase.rpc("chat_author_names", { p_company: companyId, p_ids: unknown });
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const id of unknown) next[id] = "";
      const support: string[] = [];
      for (const r of (data ?? []) as { id: string; full_name: string; is_support: boolean }[]) {
        next[r.id] = r.full_name;
        if (r.is_support) support.push(r.id);
      }
      setNames((cur) => ({ ...cur, ...next }));
      if (support.length) setSupportIds((cur) => new Set([...cur, ...support]));
    })();
    return () => {
      cancelled = true;
    };
  }, [messages, names, companyId]);

  // ── Прокрутка ───────────────────────────────────────────────────────────
  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // Первое открытие: к разделителю «Новые сообщения», иначе — в самый низ.
  useLayoutEffect(() => {
    if (dividerRef.current) {
      dividerRef.current.scrollIntoView({ block: "center" });
      stickToBottom.current = false;
    } else scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // После догрузки старого — держим тот же кадр; при новых внизу — прилипаем.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prependAnchor.current !== null) {
      el.scrollTop = el.scrollHeight - prependAnchor.current;
      prependAnchor.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, outgoing]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickToBottom.current = bottom;
    setAtBottom(bottom);
    if (bottom) setNewBelow(0);
  }, []);

  const loadOlder = useCallback(async () => {
    if (loadingOlder || !hasMore || !messages.length) return;
    setLoadingOlder(true);
    try {
      const supabase = await chatClient();
      const res = await fetchOlder(supabase, companyId, messages[0]);
      if (!res) return;
      const el = scrollRef.current;
      if (el) prependAnchor.current = el.scrollHeight - el.scrollTop;
      setMessages((cur) => mergeMessages(res.messages, cur));
      setHasMore(res.hasMore);
      void signImages(res.messages);
    } finally {
      setLoadingOlder(false);
    }
  }, [loadingOlder, hasMore, messages, companyId, signImages]);

  useEffect(() => {
    const el = topRef.current;
    const root = scrollRef.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadOlder();
      },
      { root, rootMargin: "200px 0px 0px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loadOlder]);

  // ── «Прочитано» ─────────────────────────────────────────────────────────
  // Всё до последнего сообщения, что на экране при открытом чате в видимой вкладке.
  const lastMarked = useRef<string | null>(null);
  const markTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Забытая открытой вкладка не «читает» (правило простоя `activity/idle.ts`):
  // иначе автор видел ✓✓, которых никто не видел. Вернулся человек — `resumed`
  // перезапускает отметку того, что сейчас внизу экрана.
  const [resumed, setResumed] = useState(0);
  useEffect(() => onUserResume(() => setResumed((n) => n + 1)), []);
  useEffect(() => {
    if (!atBottom) return;
    const last = messages[messages.length - 1];
    if (!last || last.id === lastMarked.current) return;
    if (markTimer.current) clearTimeout(markTimer.current);
    markTimer.current = setTimeout(async () => {
      if (!userIsActive()) return;
      lastMarked.current = last.id;
      const supabase = await chatClient();
      const { error } = await supabase.rpc("chat_mark_read", { p_company: companyId, p_message_id: last.id });
      if (!error) clearUnread(userId, companyId);
      else lastMarked.current = null;
    }, 600);
    return () => {
      if (markTimer.current) clearTimeout(markTimer.current);
    };
  }, [messages, atBottom, companyId, userId, resumed]);

  const refreshHorizon = useCallback(async () => {
    const supabase = await chatClient();
    const { data } = await supabase.rpc("chat_read_horizon", { p_company: companyId });
    setHorizon((data as string | null) ?? null);
  }, [companyId]);

  // ── Живые события ───────────────────────────────────────────────────────
  // Дозапрос после переподключения (§ 7): строго после последнего известного,
  // не больше 200; пропущено больше — лента заменяется последней страницей, а
  // «ещё раньше» остаётся включённым. Слить последние 50 с тем, что было, нельзя:
  // середина пропала бы молча, а подгрузка старых шла бы от первого сообщения.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const resync = useCallback(async () => {
    const supabase = await chatClient();
    const last = messagesRef.current[messagesRef.current.length - 1];
    if (last) {
      const since = await fetchSince(supabase, companyId, last);
      if (!since) return;
      const plan = catchUpPlan(since);
      if (plan.kind === "merge") {
        // Дозапрос «после последнего» не видит правок, удалений и реакций уже
        // загруженных сообщений (их события терялись, пока не было канала), поэтому
        // конец ленты перечитываем тоже — как было до догрузки (проверка стыков 28.09).
        const latest = await fetchLatest(supabase, companyId, CHAT_PAGE_SIZE);
        const fresh = [...plan.messages, ...(latest ?? [])];
        if (fresh.length) {
          setMessages((cur) => mergeMessages(cur, fresh));
          void signImages(fresh);
        }
        void refreshHorizon();
        return;
      }
    }
    const latest = await fetchLatest(supabase, companyId, CHAT_PAGE_SIZE);
    if (!latest) return;
    if (last) {
      // Лента целиком заменяется концом: старое дочитает прокрутка вверх.
      stickToBottom.current = true;
      setNewBelow(0);
      setMessages(latest);
      setHasMore(true);
    } else {
      setMessages((cur) => mergeMessages(cur, latest));
      if (latest.length >= CHAT_PAGE_SIZE) setHasMore(true);
    }
    void signImages(latest);
    void refreshHorizon();
  }, [companyId, signImages, refreshHorizon]);

  const horizonTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsubscribe = subscribeChat(
      companyId,
      async (e) => {
        if (e.type === "read") {
          if (horizonTimer.current) clearTimeout(horizonTimer.current);
          horizonTimer.current = setTimeout(() => void refreshHorizon(), 800);
          return;
        }
        if (e.type === "resync") {
          void resync();
          return;
        }
        const supabase = await chatClient();
        const msg = await fetchMessage(supabase, e.id);
        if (!msg) return;
        setMessages((cur) => mergeMessages(cur, [msg]));
        // Своё из этой же вкладки уже стоит пузырём «отправляется» — снимаем его.
        setOutgoing((cur) => cur.filter((o) => o.clientId !== msg.client_id));
        void signImages([msg]);
        const hidden = applyModeration([msg], modRef.current).length === 0;
        if (e.op === "insert" && msg.author_id !== userId && !hidden && !stickToBottom.current) setNewBelow((n) => n + 1);
      },
      setConnected,
      props.isSupport ? {} : { presenceKey: userId },
    );
    return () => {
      unsubscribe();
      if (horizonTimer.current) clearTimeout(horizonTimer.current);
    };
  }, [companyId, userId, signImages, refreshHorizon, resync, props.isSupport]);

  // Запасной путь: канал не поднялся — дозапрос раз в 20 с, пока вкладка видна.
  useEffect(() => {
    if (connected) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void resync();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [connected, resync]);

  // ── Отправка ────────────────────────────────────────────────────────────
  const draftKey = `kw-chat-draft:${companyId}`;
  // Черновик — из памяти вкладки, но только ПОСЛЕ гидратации: иначе текст
  // поля и доступность кнопки расходятся с серверной разметкой.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [text, setText] = useState("");
  const [draftApplied, setDraftApplied] = useState(false);
  if (hydrated && !draftApplied) {
    setDraftApplied(true);
    try {
      const draft = sessionStorage.getItem(draftKey);
      if (draft) setText(draft);
    } catch {
      /* приватное окно */
    }
  }
  const [uploads, setUploads] = useState<Upload[]>([]);
  useEffect(() => {
    if (editing || !draftApplied) return;
    try {
      if (text) sessionStorage.setItem(draftKey, text);
      else sessionStorage.removeItem(draftKey);
    } catch {
      /* приватное окно */
    }
  }, [text, draftKey, editing, draftApplied]);

  const deliver = useCallback(
    async (o: Outgoing) => {
      setOutgoing((cur) => cur.map((x) => (x.clientId === o.clientId ? { ...x, status: "sending", error: undefined } : x)));
      stickToBottom.current = true;
      try {
        const attachments: ChatAttachmentInput[] = o.uploads
          .filter((u) => u.status === "done" && u.path)
          .map((u) => ({ path: u.path!, kind: u.kind, name: u.name, width: u.width ?? null, height: u.height ?? null }));
        const saved = await sendChatMessage({ clientId: o.clientId, body: o.body, attachments });
        const supabase = await chatClient();
        const full = (await fetchMessage(supabase, saved.id)) ?? { ...saved, company_chat_attachments: [] };
        setMessages((cur) => mergeMessages(cur, [full]));
        setOutgoing((cur) => cur.filter((x) => x.clientId !== o.clientId));
        void signImages([full]);
      } catch (e) {
        const code = errorCode(e);
        setOutgoing((cur) =>
          cur.map((x) => (x.clientId === o.clientId ? { ...x, status: "failed", error: code ? tError(code) : undefined } : x)),
        );
      }
    },
    [signImages, tError],
  );

  // Файл с ошибкой держит отправку: иначе сообщение ушло бы без него молча.
  const uploading = uploads.some((u) => u.status === "uploading" || u.status === "error");
  const readyUploads = uploads.filter((u) => u.status === "done");
  const canSend = !uploading && (text.trim().length > 0 || readyUploads.length > 0) && graphemeCount(text) <= CHAT_MAX_BODY;

  async function submit() {
    if (!canSend) return;
    if (editing) {
      const target = editing;
      try {
        const saved = await editChatMessage(target.id, text);
        setMessages((cur) => mergeMessages(cur, [{ ...target, ...saved, company_chat_attachments: target.company_chat_attachments }]));
        setEditing(null);
        setText("");
      } catch (e) {
        setNotice(tError(errorCode(e)));
      }
      return;
    }
    const o: Outgoing = {
      clientId: crypto.randomUUID(),
      body: text,
      uploads: readyUploads,
      status: "sending",
      createdAt: new Date().toISOString(),
    };
    setOutgoing((cur) => [...cur, o]);
    setText("");
    setUploads([]);
    void deliver(o);
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const room = CHAT_MAX_ATTACHMENTS - uploads.length;
    const picked = [...files].slice(0, Math.max(0, room));
    if (files.length > room) setNotice(t("chatErrTooManyFiles"));
    for (const file of picked) {
      const problem = checkChatFile(file);
      if (problem) {
        setNotice(t("chatErrFileTooLarge"));
        continue;
      }
      const kind = chatAttachmentKind(file);
      const key = crypto.randomUUID();
      setUploads((cur) => [...cur, { key, kind, name: file.name, size: file.size, status: "uploading" }]);
      void (async () => {
        try {
          // Любой файл — как octet-stream: бакет пускает только его и JPEG, а
          // браузер такой объект не открывает, только сохраняет. Тип части формы
          // берётся из Blob, поэтому переупаковываем (иначе уйдёт text/csv и т. п.).
          let body: Blob = new Blob([file], { type: CHAT_STORED_TYPE.file });
          let width: number | undefined;
          let height: number | undefined;
          let preview: string | undefined;
          if (kind === "image") {
            const { compressImage } = await import("@/lib/fleet/photo-upload");
            body = await compressImage(file);
            try {
              const bmp = await createImageBitmap(body);
              width = bmp.width;
              height = bmp.height;
              bmp.close();
            } catch {
              /* размеров не будет — лента подстроится */
            }
            preview = URL.createObjectURL(body);
          }
          const path = `${chatFolder(companyId, userId)}${chatObjectName(file.name, kind, key.slice(0, 8))}`;
          const supabase = await chatClient();
          const { error } = await supabase.storage
            .from(CHAT_BUCKET)
            .upload(path, body, { contentType: CHAT_STORED_TYPE[kind], upsert: false });
          if (error) throw error;
          setUploads((cur) =>
            cur.map((u) => (u.key === key ? { ...u, status: "done", path, width, height, preview, size: body.size } : u)),
          );
        } catch (err) {
          console.error("[chat] upload failed:", err instanceof Error ? err.message : err);
          setUploads((cur) => cur.map((u) => (u.key === key ? { ...u, status: "error" } : u)));
          setNotice(t("chatErrUploadFailed"));
        }
      })();
    }
  }

  function removeUpload(u: Upload) {
    setUploads((cur) => cur.filter((x) => x.key !== u.key));
    if (u.preview) URL.revokeObjectURL(u.preview);
    if (u.path) void discardChatUpload(u.path).catch(() => undefined);
  }

  async function onDelete(m: ChatFeedMessage) {
    setMenuFor(null);
    if (!(await confirm(t("chatDeleteConfirm"), t("delete")))) return;
    try {
      await deleteChatMessage(m.id);
      const supabase = await chatClient();
      const fresh = await fetchMessage(supabase, m.id);
      if (fresh) setMessages((cur) => mergeMessages(cur, [fresh]));
    } catch (e) {
      setNotice(tError(errorCode(e)));
    }
  }

  async function react(m: ChatFeedMessage, emoji: string) {
    try {
      await toggleChatReaction(m.id, emoji);
      const supabase = await chatClient();
      const fresh = await fetchMessage(supabase, m.id);
      if (fresh) setMessages((cur) => mergeMessages(cur, [fresh]));
    } catch (e) {
      setNotice(tError(errorCode(e)));
    }
  }

  async function onErase(memberId: string) {
    if (!(await confirm(t("chatEraseUserConfirm"), t("delete")))) return;
    try {
      await eraseChatUser(memberId);
      setNotice(t("chatErased"));
      void resync();
      // Список «бывших» приходит с сервера — перечитать страницу, чтобы стёртый ушёл из него.
      router.refresh();
    } catch (e) {
      setNotice(tError(errorCode(e)));
    }
  }

  // ── Жалоба и «скрыть человека» (274) ────────────────────────────────────
  const modCtx = (m: ChatFeedMessage) => ({
    userId,
    isSupport: Boolean(props.isSupport),
    isDemo: props.isDemo,
    authorRole: (m.author_id && supportIds.has(m.author_id) ? "support" : roles.get(m.author_id ?? "")) as ChatRole | undefined,
  });

  async function onMute(m: ChatFeedMessage) {
    setMenuFor(null);
    const author = m.author_id;
    if (!author) return;
    const name = names[author] || t("chatFormerMember");
    if (!(await confirm(tf("chatMuteConfirm", { name }), t("chatMute")))) return;
    try {
      await muteChatUser(author);
      setMod((cur) => ({ ...cur, mutedAuthors: new Set([...cur.mutedAuthors, author]) }));
      showOk(t("chatMutedToast"));
    } catch (e) {
      setNotice(tError(errorCode(e)));
    }
  }

  // ── Отрисовка ───────────────────────────────────────────────────────────
  const shown = useMemo(() => applyModeration(messages, mod), [messages, mod]);
  const feed = useMemo(() => buildFeed(shown, timezone, firstUnreadId), [shown, timezone, firstUnreadId]);
  const memberCount = directory.members.length;
  const kb = useKeyboardInset();
  const composerRef = useRef<HTMLDivElement>(null);
  // Клавиатура iOS не двигает раскладку: поднимаем поле ввода над ней сами на
  // столько, на сколько она заходит на него. Под полем ввода — нижнее меню;
  // его высоту меряем, пока клавиатуры нет, и вычитаем.
  const [below, setBelow] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    const measure = () => {
      const el = composerRef.current;
      if (!el) return;
      const inset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      if (inset > 0) return;
      setBelow(Math.max(0, Math.round(window.innerHeight - el.getBoundingClientRect().bottom)));
    };
    const id = requestAnimationFrame(measure);
    vv?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(id);
      vv?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  const kbLift = kb > 0 ? Math.max(0, kb - below) : 0;
  useEffect(() => {
    if (kbLift > 0 && stickToBottom.current) scrollToBottom();
  }, [kbLift, scrollToBottom]);

  const authorLabel = (m: ChatFeedMessage) => {
    if (!m.author_id) return t("chatErasedPerson");
    const name = names[m.author_id] || "—";
    const loc = multiLocation && m.posted_from_org_id ? locations.get(m.posted_from_org_id) : null;
    return loc ? `${name} · ${depotLabel(loc, t("depotHead"))}` : name;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" style={kbLift ? { paddingBottom: kbLift } : undefined}>
      {/* Шапка чата: фирма и участники */}
      {/* Геометрия под стиль приложения (28.09): шапка и поле ввода — плавающие
          скруглённые панели, как шапка и нижняя панель оболочки, а не полосы во
          всю ширину. */}
      <div className="mx-2 mt-2 flex shrink-0 items-center justify-between gap-2 rounded-3xl border border-border bg-card px-4 py-2 shadow-sm">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{tf("chatTitle", { name: props.companyName })}</p>
          <button
            type="button"
            onClick={() => {
              setNow(Date.now());
              setOnlineOpen(true);
            }}
            className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <span aria-hidden="true" className="size-2 rounded-full bg-emerald-500" />
            {tf("chatOnlineCount", { n: onlineCount(directory.members, presence.online) })}
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setMembersOpen(true)}
            className="shrink-0 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-muted"
          >
            <AppIcon name="users" className="mr-1 inline size-3.5 -translate-y-px" />
            {tf("chatMembersCount", { n: memberCount })}
          </button>
        </div>
      </div>
      <ChatSwitchedBanner companyName={props.companyName} />
      <ChatPushCard
        pushKey={pushOn ? (props.pushKey ?? null) : null}
        nativeOn={pushOn && Boolean(props.nativePush)}
        userId={userId}
        disabled={Boolean(props.muted)}
      />
      {!connected && (
        <p className="mx-auto mt-2 w-fit shrink-0 rounded-full bg-muted px-3 py-1 text-center text-[11px] text-muted-foreground">{t("chatOffline")}</p>
      )}

      {/* Лента */}
      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
        <div ref={topRef} aria-hidden="true" className="h-px" />
        {loadingOlder && <p className="py-2 text-center text-xs text-muted-foreground">…</p>}
        {!hasMore && shown.length > 0 && (
          <p className="py-3 text-center text-[11px] text-muted-foreground">{t("chatHistoryStart")}</p>
        )}
        {unreadAbove && hasMore && (
          <button
            type="button"
            onClick={() => void loadOlder()}
            className="mx-auto my-2 block rounded-full bg-accent/15 px-3 py-1 text-xs font-medium text-accent"
          >
            ↑ {t("chatUnreadAbove")}
          </button>
        )}
        {shown.length === 0 && outgoing.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex size-14 items-center justify-center rounded-full bg-accent/15 text-accent">
              <AppIcon name="chat" className="size-7" />
            </div>
            <p className="text-sm text-muted-foreground">{props.isAdmin ? t("chatEmptyAdmin") : t("chatEmpty")}</p>
          </div>
        )}

        {feed.map((item, i) => {
          if (item.type === "day") {
            const lbl = dayLabel(item.day, today);
            return (
              <div key={`d-${item.day}`} className="sticky top-0 z-[1] my-2 flex justify-center">
                <span className="rounded-full bg-muted/90 px-3 py-0.5 text-[11px] font-medium text-muted-foreground backdrop-blur">
                  {"key" in lbl ? t(lbl.key) : lbl.date}
                </span>
              </div>
            );
          }
          if (item.type === "unread") {
            return (
              <div key={`u-${i}`} ref={dividerRef} className="my-2 flex items-center gap-2 text-[11px] font-semibold text-accent">
                <span className="h-px flex-1 bg-accent/40" />
                {t("chatNewDivider")}
                <span className="h-px flex-1 bg-accent/40" />
              </div>
            );
          }
          const m = item.msg;
          const prev = feed[i - 1];
          const own = m.author_id === userId;
          const grouped = prev?.type === "msg" && prev.msg.author_id === m.author_id && !prev.msg.deleted_at && !m.deleted_at;
          // Фото — у последнего сообщения серии, как в Телеграме.
          const next = feed[i + 1];
          const groupEnd = !(next?.type === "msg" && next.msg.author_id === m.author_id && !next.msg.deleted_at && !m.deleted_at);
          return (
            <Bubble
              key={m.id}
              m={m}
              own={own}
              showAuthor={!own && !grouped}
              author={authorLabel(m)}
              avatar={
                own ? null : groupEnd ? (
                  <ChatAvatar id={m.author_id ?? ""} name={m.author_id ? names[m.author_id] || "" : ""} version={m.author_id ? avatars[m.author_id] : undefined} size={32} />
                ) : (
                  <span aria-hidden="true" className="w-8 shrink-0" />
                )
              }
              role={
                m.author_id && !m.deleted_at
                  ? supportIds.has(m.author_id)
                    ? "support"
                    : (roles.get(m.author_id) ?? null)
                  : null
              }
              time={formatTime(m.created_at, timezone, locale)}
              mark={readMark(m, userId, horizon)}
              imageUrls={imageUrls}
              menu={menuEnabled(m, {
                canWrite: props.canWrite,
                userId,
                isAdmin: props.isAdmin,
                now,
                canReport: canReportMessage(m, modCtx(m)),
              })}
              userId={userId}
              onReact={props.canWrite ? (emoji) => void react(m, emoji) : null}
              onMenu={() => {
                setNow(Date.now());
                setMenuFor(m);
              }}
              onImage={setLightbox}
            />
          );
        })}

        {outgoing.map((o) => (
          <div key={o.clientId} className="my-1 flex justify-end">
            <div className="max-w-[82%] rounded-[1.35rem] rounded-br-md bg-accent/15 px-3.5 py-2 text-sm opacity-80">
              {o.uploads.length > 0 && (
                <p className="mb-1 text-xs text-muted-foreground">
                  <AppIcon name="paperclip" className="mr-1 inline size-3.5" />
                  {o.uploads.map((u) => u.name).join(", ")}
                </p>
              )}
              {o.body.trim() && <p className="whitespace-pre-wrap break-words">{o.body.trim()}</p>}
              {o.status === "sending" ? (
                <p className="mt-0.5 text-right text-[11px] text-muted-foreground">…</p>
              ) : (
                <div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-[11px]">
                  <span className="text-danger">{o.error ?? t("chatNotSent")}</span>
                  <button type="button" onClick={() => void deliver(o)} className="font-semibold text-accent underline">
                    {t("chatRetry")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutgoing((cur) => cur.filter((x) => x.clientId !== o.clientId))}
                    className="text-muted-foreground underline"
                  >
                    {t("cancel")}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {!atBottom && (
        <div className="pointer-events-none relative">
          <button
            type="button"
            onClick={() => {
              stickToBottom.current = true;
              setNewBelow(0);
              scrollToBottom(true);
            }}
            aria-label={t("chatJumpLatest")}
            className="pointer-events-auto absolute -top-14 right-3 flex size-10 items-center justify-center rounded-full border border-border bg-card shadow-lg"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-5">
              <path d="m6 9 6 6 6-6" />
            </svg>
            {newBelow > 0 && (
              <span className="absolute -right-1 -top-1 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                {newBelow > 99 ? "99+" : newBelow}
              </span>
            )}
          </button>
        </div>
      )}

      {notice &&
        (notice === okNotice ? (
          <p role="status" className="mx-2 mb-1 shrink-0 rounded-2xl bg-muted px-4 py-1.5 text-xs text-foreground">
            {notice}
          </p>
        ) : (
          <p role="alert" className="mx-2 mb-1 shrink-0 rounded-2xl bg-danger/10 px-4 py-1.5 text-xs text-danger">
            {notice}
          </p>
        ))}

      {/* Поле ввода */}
      {/* cv-visible: меню скрепки выпадает за край панели (globals.css). */}
      <div ref={composerRef} className="cv-visible mx-2 mb-2 shrink-0 rounded-[1.75rem] border border-border bg-card p-1.5 shadow-sm">
        {props.canWrite ? (
          <Composer
            text={text}
            setText={setText}
            uploads={uploads}
            editing={editing}
            canSend={canSend}
            onCancelEdit={() => {
              setEditing(null);
              setText("");
            }}
            onSubmit={() => void submit()}
            onFiles={(f) => void addFiles(f)}
            onRemoveUpload={removeUpload}
          />
        ) : (
          <p className="px-2 py-2 text-center text-xs text-muted-foreground">{t("chatReadOnly")}</p>
        )}
      </div>

      {menuFor && (
        <MessageMenu
          onClose={() => setMenuFor(null)}
          onEdit={
            props.canWrite && canEditMessage(menuFor, userId, now)
              ? () => {
                  setEditing(menuFor);
                  setText(menuFor.body ?? "");
                  setMenuFor(null);
                }
              : null
          }
          onDelete={canDeleteMessage(menuFor, userId, props.isAdmin, now) ? () => void onDelete(menuFor) : null}
          onReact={
            props.canWrite && !menuFor.deleted_at
              ? (emoji) => {
                  const target = menuFor;
                  setMenuFor(null);
                  void react(target, emoji);
                }
              : null
          }
          onReport={
            canReportMessage(menuFor, modCtx(menuFor))
              ? () => {
                  setReportFor(menuFor);
                  setMenuFor(null);
                }
              : null
          }
          onMute={canMuteAuthor(menuFor, modCtx(menuFor)) ? () => void onMute(menuFor) : null}
        />
      )}

      {reportFor && (
        <ReportSheet
          message={reportFor}
          onClose={() => setReportFor(null)}
          onSent={() => {
            const id = reportFor.id;
            setReportFor(null);
            setMod((cur) => ({ ...cur, hiddenMessages: new Set([...cur.hiddenMessages, id]) }));
            showOk(t("chatReportSent"));
          }}
        />
      )}

      {onlineOpen && (
        <OnlineSheet
          entries={onlineList(directory.members, presence.online, presence.seen, now)}
          userId={userId}
          avatars={avatars}
          onClose={() => setOnlineOpen(false)}
        />
      )}

      {membersOpen && (
        <MembersSheet
          directory={directory}
          avatars={avatars}
          userId={userId}
          isAdmin={props.isAdmin}
          noAccountCount={props.noAccountCount}
          onErase={(id) => void onErase(id)}
          onClose={() => setMembersOpen(false)}
        />
      )}

      {lightbox &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex h-[100dvh] items-center justify-center bg-black/90 p-2"
            {...lightboxBackdrop}
            role="dialog"
            aria-modal="true"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightbox} alt="" className="max-h-full max-w-full object-contain" onClick={() => setLightbox(null)} />
          </div>,
          document.body,
        )}
      {dialog}
    </div>
  );
}

// ── Пузырь ─────────────────────────────────────────────────────────────────

function Bubble({
  m,
  own,
  showAuthor,
  author,
  avatar,
  role,
  time,
  mark,
  imageUrls,
  menu,
  onMenu,
  onImage,
  userId,
  onReact,
}: {
  m: ChatFeedMessage;
  own: boolean;
  showAuthor: boolean;
  author: string;
  /** Фото или инициалы автора (чужие сообщения); место под ним — у середины серии. */
  avatar: React.ReactNode;
  role: ChatRole;
  time: string;
  mark: "sent" | "read" | null;
  imageUrls: Record<string, string>;
  menu: boolean;
  onMenu: () => void;
  onImage: (url: string) => void;
  userId: string;
  /** null — реагировать нельзя (read_only); чипы тогда только показывают. */
  onReact: ((emoji: string) => void) | null;
}) {
  const { t, locale } = useI18n();
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleted = Boolean(m.deleted_at);
  const atts = m.company_chat_attachments ?? [];
  const images = atts.filter((a) => a.kind === "image");
  const files = atts.filter((a) => a.kind === "file");
  const badge = roleBadgeKey(role);
  // 1–3 эмодзи без вложений — крупно и без пузыря, как в Телеграме.
  const bigEmoji = !deleted && atts.length === 0 ? emojiOnlyCount(m.body) : 0;
  // Подпись файла зависит от устройства: после монтирования (на сервере и при
  // гидратации — прежняя, иначе расхождение разметки).
  const opensInPage = useSyncExternalStore(subscribeNever, wantsInPageViewer, () => false);
  const reactions = deleted ? [] : summarizeReactions(m.company_chat_reactions ?? [], userId);

  // Долгое нажатие — то же меню, что «⋯».
  const pressHandlers = menu
    ? {
        onTouchStart: () => {
          press.current = setTimeout(onMenu, 500);
        },
        onTouchEnd: () => {
          if (press.current) clearTimeout(press.current);
        },
        onTouchMove: () => {
          if (press.current) clearTimeout(press.current);
        },
        onContextMenu: (e: React.MouseEvent) => {
          e.preventDefault();
          onMenu();
        },
      }
    : {};

  async function download(path: string, name: string) {
    const signedUrl = async () => {
      const supabase = await chatClient();
      // Имя в `download` — только ASCII: storage-js кодирует его дважды, и «Счёт.pdf»
      // доезжал бы как «%D0%A1…» (спек 02.10 § 2, П1).
      const { data } = await supabase.storage
        .from(CHAT_BUCKET)
        .createSignedUrl(path, 60, { download: name ? storageDownloadName(name) : true });
      return data?.signedUrl ?? null;
    };
    // Телефон и приложение: просмотр открывается сразу («Открываю…», ✕), ссылку подписываем уже
    // в нём — ✕ и новое нажатие во время ожидания отменяют показ (спек § 6.2). Имя — исходное:
    // у Storage UTF-8 кросс-доменно не прочесть.
    if (wantsInPageViewer()) {
      await openSignedAfter(name, gestureStart(), async () => ({ url: await signedUrl(), name }));
      return;
    }
    // ПК — загрузкой (Content-Disposition: attachment), как было. Не переход по ссылке: на
    // iPhone с экрана «Домой» он запирает в просмотрщике без «назад» (02.10).
    const url = await signedUrl();
    if (url) await openSigned(url, name || undefined);
  }

  return (
    <div className={`group my-0.5 flex items-end gap-1 ${own ? "justify-end" : "justify-start"} ${showAuthor ? "mt-2" : ""}`}>
      {own && menu && (
        <button
          type="button"
          aria-label={t("chatMore")}
          onClick={onMenu}
          className="mb-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          ⋯
        </button>
      )}
      {avatar}
      <div
        {...pressHandlers}
        className={`chat-text max-w-[82%] select-text rounded-[1.35rem] px-3.5 py-2 text-sm ${
          bigEmoji
            ? "bg-transparent px-1"
            : deleted
            ? "border border-dashed border-border bg-transparent italic text-muted-foreground"
            : own
              ? "rounded-br-md bg-accent/15"
              : role === "support"
                ? // Поддержка KEPwise — свой цвет, чтобы не спутать с админом фирмы.
                  "rounded-bl-md border border-amber-500/50 bg-amber-500/[0.08]"
                : badge
                ? // Сообщение админа или владельца: тот же пузырь, но с акцентной
                  // рамкой и лёгким оттенком — видно, чьё слово, без крика.
                  "rounded-bl-md border border-accent/40 bg-accent/[0.07]"
                : "rounded-bl-md bg-muted"
        }`}
      >
        {showAuthor && (
          <p className="mb-0.5 flex min-w-0 items-center gap-1.5 text-[11px] font-semibold">
            <span
              className={`truncate ${role === "support" ? "text-amber-600 dark:text-amber-400" : badge ? "text-accent" : "text-foreground/70"}`}
            >
              {author}
            </span>
            {badge && <RoleBadge label={t(badge)} support={role === "support"} />}
          </p>
        )}
        {deleted ? (
          <p className="text-[13px]">{t(tombstoneKey(m.delete_kind))}</p>
        ) : (
          <>
            {images.length > 0 && (
              <div className={`-mx-1.5 -mt-0.5 mb-1 grid w-[min(18rem,70vw)] gap-1 ${images.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                {images.map((a) => {
                  const url = imageUrls[a.storage_path];
                  const ratio = a.width && a.height ? `${a.width} / ${a.height}` : "4 / 3";
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => url && onImage(url)}
                      className="max-h-80 overflow-hidden rounded-[1.1rem] bg-background/60"
                      style={{ aspectRatio: ratio }}
                    >
                      {url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url} alt={a.file_name} loading="lazy" className="size-full object-cover" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {files.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => void download(a.storage_path, a.file_name)}
                className="mb-1 flex w-full min-w-44 max-w-72 items-center gap-2 rounded-[1.1rem] bg-background/60 px-2 py-2 text-left"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                  <AppIcon name="file" className="size-4.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{a.file_name || "—"}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {formatBytes(a.size_bytes, locale)} · {t(opensInPage ? "docOpenFile" : "chatDownload")}
                  </span>
                </span>
                <AppIcon name="download" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
            {m.body &&
              (bigEmoji ? (
                <p className={`leading-none ${bigEmoji === 1 ? "text-5xl" : bigEmoji === 2 ? "text-4xl" : "text-3xl"}`}>{m.body.trim()}</p>
              ) : (
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
              ))}
          </>
        )}
        {reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={!onReact}
                onClick={() => onReact?.(r.emoji)}
                aria-pressed={r.mine}
                className={`chat-text inline-flex h-6 items-center gap-0.5 rounded-full px-1.5 text-[13px] leading-none ${
                  r.mine ? "bg-accent/25 ring-1 ring-accent/60" : "bg-background/70"
                }`}
              >
                <span>{r.emoji}</span>
                <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">{r.count}</span>
              </button>
            ))}
          </div>
        )}
        <p className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] text-muted-foreground">
          {m.edited_at && !deleted && <span>{t("chatEdited")}</span>}
          <span>{time}</span>
          {mark && (
            <span
              role="img"
              aria-label={mark === "read" ? t("chatReadMark") : t("chatSentMark")}
              title={mark === "read" ? t("chatReadMark") : t("chatSentMark")}
              className={mark === "read" ? "text-accent" : ""}
            >
              <ReadTicks read={mark === "read"} />
            </span>
          )}
        </p>
      </div>
      {!own && menu && (
        <button
          type="button"
          aria-label={t("chatMore")}
          onClick={onMenu}
          className="mb-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          ⋯
        </button>
      )}
    </div>
  );
}

// ── Поле ввода ─────────────────────────────────────────────────────────────

function Composer({
  text,
  setText,
  uploads,
  editing,
  canSend,
  onCancelEdit,
  onSubmit,
  onFiles,
  onRemoveUpload,
}: {
  text: string;
  setText: (v: string) => void;
  uploads: Upload[];
  editing: ChatFeedMessage | null;
  canSend: boolean;
  onCancelEdit: () => void;
  onSubmit: () => void;
  onFiles: (f: FileList | null) => void;
  onRemoveUpload: (u: Upload) => void;
}) {
  const { t, locale } = useI18n();
  const [menu, setMenu] = useState(false);
  // Меню вложений закрывается нажатием мимо. Прозрачная кнопка-фон под ним (`fixed inset-0`)
  // этого не обеспечивала: поле ввода стоит на «стекле», а оно для fixed-потомков само
  // становится экраном — фон накрывал только поле (прогон на iPhone, 11.11).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.("[data-attach-menu]")) setMenu(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [menu]);
  const photoRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // Поле растёт с текстом до шести строк.
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [text]);

  const pick = (ref: React.RefObject<HTMLInputElement | null>) => {
    setMenu(false);
    ref.current?.click();
  };
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFiles(e.target.files);
    e.target.value = "";
  };

  return (
    <div>
      {editing && (
        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-full bg-accent/10 px-3 py-1.5 text-xs">
          <span className="font-medium text-accent">
            <AppIcon name="pencil" className="mr-1 inline size-3.5" />
            {t("chatEditing")}
          </span>
          <button type="button" onClick={onCancelEdit} className="text-muted-foreground underline">
            {t("cancel")}
          </button>
        </div>
      )}
      {uploads.length > 0 && (
        <div className="no-scrollbar mb-1.5 flex gap-1.5 overflow-x-auto pb-1">
          {uploads.map((u) => (
            <div
              key={u.key}
              className={`relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${
                u.status === "error" ? "border-danger" : "border-border"
              } bg-muted`}
              title={u.name}
            >
              {u.preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={u.preview} alt="" className="size-full object-cover" />
              ) : (
                <span className="flex flex-col items-center px-1 text-center">
                  <AppIcon name="file" className="size-5 text-muted-foreground" />
                  <span className="mt-0.5 w-14 truncate text-[9px] text-muted-foreground">{u.name}</span>
                  {u.status === "done" && (
                    <span className="text-[9px] text-muted-foreground">{formatBytes(u.size, locale)}</span>
                  )}
                </span>
              )}
              {u.status === "uploading" && (
                <span className="absolute inset-0 flex items-center justify-center bg-background/60" aria-label={t("chatUploading")}>
                  <span className="size-5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                </span>
              )}
              <button
                type="button"
                aria-label={t("delete")}
                onClick={() => onRemoveUpload(u)}
                className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-black/60 text-[11px] text-white"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="relative flex items-end gap-1.5">
        {!editing && (
          <>
            <button
              type="button"
              data-attach-menu
              aria-label={t("chatAttach")}
              aria-expanded={menu}
              onClick={() => setMenu((v) => !v)}
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <AppIcon name="paperclip" className="size-5" />
            </button>
            {menu && (
              <>
                <button
                  type="button"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="fixed inset-0 z-10 cursor-default"
                  onClick={() => setMenu(false)}
                />
                <div data-attach-menu className="absolute bottom-14 left-0 z-20 w-56 overflow-hidden rounded-2xl border border-border bg-background shadow-xl">
                  <MenuItem icon="camera" label={t("chatAttachPhoto")} onClick={() => pick(photoRef)} />
                  <MenuItem icon="camera" label={t("chatAttachCamera")} onClick={() => pick(cameraRef)} />
                  <MenuItem icon="file" label={t("chatAttachFile")} onClick={() => pick(fileRef)} />
                </div>
              </>
            )}
            <input ref={photoRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={onChange} />
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onChange} />
            <input ref={fileRef} type="file" multiple hidden onChange={onChange} />
          </>
        )}
        <textarea
          ref={areaRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter на компьютере отправляет, Shift+Enter — новая строка. На
            // телефоне Enter — новая строка: отправка только кнопкой.
            if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder={t("chatPlaceholder")}
          className="chat-text min-h-11 w-full min-w-0 flex-1 resize-none rounded-3xl bg-transparent px-2 py-2.5 text-sm leading-5 outline-none"
        />
        <button
          type="button"
          aria-label={editing ? t("save") : t("chatSend")}
          disabled={!canSend}
          onClick={onSubmit}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:opacity-40"
        >
          {editing ? <AppIcon name="ok" className="size-5" /> : <AppIcon name="send" className="size-5" />}
        </button>
      </div>
    </div>
  );
}

function MenuItem({ icon, label, onClick }: { icon: "camera" | "file"; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm hover:bg-muted">
      <AppIcon name={icon} className="size-4.5 text-muted-foreground" />
      {label}
    </button>
  );
}

// ── Меню сообщения ─────────────────────────────────────────────────────────

function MessageMenu({
  onClose,
  onEdit,
  onDelete,
  onReact,
  onReport,
  onMute,
}: {
  onClose: () => void;
  onEdit: (() => void) | null;
  onDelete: (() => void) | null;
  onReact: ((emoji: string) => void) | null;
  onReport: (() => void) | null;
  onMute: (() => void) | null;
}) {
  const { t } = useI18n();
  const backdrop = useBackdropDismiss(onClose);
  const [picking, setPicking] = useState(false);
  return createPortal(
    <div className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/40" {...backdrop} role="dialog" aria-modal="true">
      <div
        className="w-full max-w-lg space-y-2 rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
      >
        {onReact && (
          // Компактная полоса реакций как в Телеграме; «+» — любая эмодзи с
          // клавиатуры устройства (без тяжёлой библиотеки на телефоне).
          <div className="chat-text mx-auto flex w-fit items-center gap-0.5 rounded-full border border-border bg-background px-1.5 py-1 shadow-lg">
            {QUICK_REACTIONS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => onReact(e)}
                className="flex size-9 items-center justify-center rounded-full text-[26px] leading-none transition-transform hover:bg-muted active:scale-90"
              >
                {e}
              </button>
            ))}
            {picking ? (
              <input
                autoFocus
                aria-label={t("chatReactOther")}
                inputMode="text"
                onChange={(ev) => {
                  const e = firstEmoji(ev.target.value);
                  if (e) onReact(e);
                  else ev.target.value = "";
                }}
                className="h-9 w-12 rounded-full border border-border bg-card text-center text-[22px]"
              />
            ) : (
              <button
                type="button"
                aria-label={t("chatReactOther")}
                onClick={() => setPicking(true)}
                className="flex size-9 items-center justify-center rounded-full text-lg text-muted-foreground hover:bg-muted"
              >
                +
              </button>
            )}
          </div>
        )}
        {onEdit && (
          <button type="button" onClick={onEdit} className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-border px-3 text-sm">
            <AppIcon name="pencil" className="size-4.5 text-muted-foreground" />
            {t("edit")}
          </button>
        )}
        {onDelete && (
          <button type="button" onClick={onDelete} className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-border px-3 text-sm text-danger">
            <AppIcon name="trash" className="size-4.5" />
            {t("delete")}
          </button>
        )}
        {onReport && (
          <button type="button" onClick={onReport} className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-border px-3 text-sm">
            <AppIcon name="warn" className="size-4.5 text-muted-foreground" />
            {t("chatReport")}
          </button>
        )}
        {onMute && (
          <button type="button" onClick={onMute} className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-border px-3 text-sm">
            <AppIcon name="eye" className="size-4.5 text-muted-foreground" />
            {t("chatMute")}
          </button>
        )}
        <button type="button" onClick={onClose} className="min-h-11 w-full rounded-full border border-border text-sm text-muted-foreground">
          {t("cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

// ── Участники ──────────────────────────────────────────────────────────────

function MembersSheet({
  directory,
  avatars,
  userId,
  isAdmin,
  noAccountCount,
  onErase,
  onClose,
}: {
  directory: ChatDirectory;
  avatars: Record<string, string>;
  userId: string;
  isAdmin: boolean;
  noAccountCount: number | null;
  onErase: (id: string) => void;
  onClose: () => void;
}) {
  const { t, tf } = useI18n();
  const backdrop = useBackdropDismiss(onClose);
  const locations = new Map(directory.locations.map((l) => [l.id, l]));
  const multi = directory.locations.length > 1;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/40" {...backdrop} role="dialog" aria-modal="true">
      <div
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
      >
        <p className="text-sm font-semibold">{t("chatMembersTitle")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("chatMembersHint")}</p>
        {isAdmin && noAccountCount !== null && noAccountCount > 0 && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs">
            <span>{tf("chatMembersNoAccount", { n: noAccountCount })}</span>
            <Link href="/settings/team" className="shrink-0 font-semibold text-accent underline">
              {t("chatInvite")}
            </Link>
          </div>
        )}
        <ul className="mt-3 divide-y divide-border">
          {directory.members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2">
              <ChatAvatar id={m.id} name={m.name} version={avatars[m.id]} size={36} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5 text-sm">
                  <span className="truncate">{m.name || "—"}</span>
                  {roleBadgeKey(m.role) && <RoleBadge label={t(roleBadgeKey(m.role)!)} />}
                </span>
                {multi && (
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {m.orgs
                      .map((id) => locations.get(id))
                      .filter((l): l is NonNullable<typeof l> => Boolean(l))
                      .map((l) => depotLabel(l, t("depotHead")))
                      .join(", ")}
                  </span>
                )}
              </span>
              {isAdmin && m.id !== userId && (
                <button
                  type="button"
                  onClick={() => onErase(m.id)}
                  className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px] text-danger"
                >
                  {t("chatEraseUser")}
                </button>
              )}
            </li>
          ))}
        </ul>
        {/* Ушедшие из фирмы — отдельно и только админу: просьбу стереть переписку
            по ст. 17 чаще всего присылают именно они. */}
        {isAdmin && (directory.former?.length ?? 0) > 0 && (
          <>
            <p className="mt-4 text-xs font-semibold text-muted-foreground">{t("chatFormerMembers")}</p>
            <ul className="mt-1 divide-y divide-border">
              {directory.former!.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 truncate text-sm text-muted-foreground">{m.name || "—"}</span>
                  <button
                    type="button"
                    onClick={() => onErase(m.id)}
                    className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px] text-danger"
                  >
                    {t("chatEraseUser")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <button type="button" onClick={onClose} className="mt-3 min-h-11 w-full rounded-full border border-border text-sm text-muted-foreground">
          {t("chatClose")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Значок «Админ» / «Владелец» у имени. */
function RoleBadge({ label, support = false }: { label: string; support?: boolean }) {
  return (
    <span
      className={`shrink-0 rounded-full px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wide ${
        support ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-accent/15 text-accent"
      }`}
    >
      {label}
    </span>
  );
}

// ── Фото участника ─────────────────────────────────────────────────────────

/**
 * Фото из карточки сотрудника (17.10), иначе — инициалы на цвете человека, как в
 * «Команде». Фото не загрузилось (сняли, карточку в архив) — тоже инициалы.
 */
function ChatAvatar({ id, name, version, size }: { id: string; name: string; version?: string; size: number }) {
  const [failed, setFailed] = useState(false);
  if (id && version && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- адрес-переход на подписанную ссылку Storage
      <img
        src={chatAvatarSrc(id, version)}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        loading="lazy"
        onError={() => setFailed(true)}
        className="shrink-0 rounded-full bg-muted object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return <InitialsAvatar name={name || "?"} seed={id || "deleted"} size={size} />;
}

// ── «В сети» ───────────────────────────────────────────────────────────────

function OnlineSheet({
  entries,
  userId,
  avatars,
  onClose,
}: {
  entries: OnlineEntry[];
  userId: string;
  avatars: Record<string, string>;
  onClose: () => void;
}) {
  const { t, tf } = useI18n();
  const backdrop = useBackdropDismiss(onClose);
  const others = entries.filter((e) => e.id !== userId);
  return createPortal(
    <div className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/40" {...backdrop} role="dialog" aria-modal="true">
      <div
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
      >
        <p className="text-sm font-semibold">{t("chatOnlineTitle")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("chatOnlineHint")}</p>
        <ul className="mt-3 divide-y divide-border">
          {entries.map((e) => {
            const badge = roleBadgeKey(e.role);
            return (
              <li key={e.id} className="flex items-center gap-3 py-2">
                <span className="relative shrink-0">
                  <ChatAvatar id={e.id} name={e.name} version={avatars[e.id]} size={36} />
                  <span
                    aria-hidden="true"
                    className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-card ${
                      e.minutesAgo === null ? "bg-emerald-500" : "bg-muted-foreground/50"
                    }`}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5 text-sm">
                    <span className="truncate">
                      {e.name || "—"}
                      {e.id === userId ? ` (${t("chatYou")})` : ""}
                    </span>
                    {badge && <RoleBadge label={t(badge)} />}
                  </span>
                  <span className={`block text-[11px] ${e.minutesAgo === null ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
                    {e.minutesAgo === null ? t("chatOnlineNow") : tf("chatSeenMinAgo", { n: e.minutesAgo })}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        {others.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">{t("chatOnlineEmpty")}</p>}
        <button type="button" onClick={onClose} className="mt-3 min-h-11 w-full rounded-full border border-border text-sm text-muted-foreground">
          {t("chatClose")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Галочки «как в Телеграме» (В4): одна — отправлено, две вплотную — кто-то
 * прочитал. Рисуем SVG, а не символы «✓✓»: у шрифтов между ними широкий
 * просвет, и пара выглядела двумя отдельными знаками (замечание владельца 28.09).
 */
function ReadTicks({ read }: { read: boolean }) {
  return (
    <svg
      viewBox={read ? "0 0 17 12" : "0 0 13 12"}
      width={read ? 17 : 13}
      height={11}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="inline-block align-[-1px]"
    >
      {read ? (
        <>
          <path d="M1.5 6.5 4.8 9.8 11.5 2.5" />
          <path d="M8.2 9.3 8.7 9.8 15.5 2.5" />
        </>
      ) : (
        <path d="M1.5 6.5 4.8 9.8 11.5 2.5" />
      )}
    </svg>
  );
}
