// Push чата фирмы (203, этап 2) — чистые правила без I/O: кому слать, что
// написать на экране блокировки, какие подписки мертвы. Рассылка
// (`notify-server.ts`) только собирает данные и зовёт эти функции.
//
// Решения владельца 28.09 (спек, конец): текст — «Имя: первые 40 знаков…» и
// фирма (В5); вложение без текста — «📷 фото» / «📎 файл»; хост KEPwise, не
// член фирмы, подписан «Поддержка KEPwise». Спек § 12.3 (Р13): не больше
// одного push на человека и фирму за непрочитанную серию, повтор в той же
// серии — не раньше 15 минут.
import { truncateGraphemes } from "./emoji";

/** Повтор push в той же непрочитанной серии — не раньше. */
export const PUSH_REPEAT_MS = 15 * 60 * 1000;
/** Пульс открытого чата (`viewing_at`) моложе этого — человек читает сейчас. */
export const PUSH_VIEWING_FRESH_MS = 45 * 1000;
/** Превью текста на экране блокировки — столько видимых знаков (графем). */
export const PUSH_PREVIEW_GRAPHEMES = 40;
/** Сколько отказов подряд терпим, прежде чем ночная уборка уберёт подписку (push_sweep). */
export const PUSH_MAX_FAILURES = 5;

export interface PushReadState {
  muted: boolean;
  last_push_at: string | null;
  last_read_message_at: string | null;
  viewing_at: string | null;
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const v = Date.parse(iso);
  return Number.isFinite(v) ? v : null;
};

export type PushSkipReason = "author" | "muted_author" | "muted" | "viewing" | "read" | "series";

/**
 * Решение по одному человеку. `null` — слать; иначе причина, почему нет.
 * Сюда попадают только действующие участники компании (Р5): уволенного и
 * отключённого рассылка не берёт вовсе.
 */
export function pushSkipReason(input: {
  userId: string;
  authorId: string | null;
  read: PushReadState | null | undefined;
  messageAt: string;
  now: number;
  /** Скрыл ли этот человек автора («скрыть человека»). */
  mutedAuthor?: boolean;
}): PushSkipReason | null {
  const { userId, authorId, read, now } = input;
  if (authorId && userId === authorId) return "author";
  if (input.mutedAuthor) return "muted_author";
  if (!read) return null; // ни разу не открывал чат и не получал push — первая серия
  if (read.muted) return "muted";
  const viewing = ms(read.viewing_at);
  if (viewing !== null && now - viewing < PUSH_VIEWING_FRESH_MS) return "viewing";
  const msgAt = ms(input.messageAt) ?? now;
  const readAt = ms(read.last_read_message_at);
  if (readAt !== null && readAt >= msgAt) return "read";
  const pushedAt = ms(read.last_push_at);
  if (pushedAt === null) return null;
  // Прочитал после прошлого push (отметка «прочитано» не раньше сообщения,
  // вызвавшего push) — началась новая серия.
  if (readAt !== null && readAt >= pushedAt) return null;
  // Та же непрочитанная серия: повтор — не раньше 15 минут.
  return msgAt - pushedAt >= PUSH_REPEAT_MS ? null : "series";
}

/** Кому слать: действующие участники минус автор, muted, читающие и серия. */
export function pickPushRecipients(input: {
  memberIds: string[];
  authorId: string | null;
  reads: Map<string, PushReadState>;
  messageAt: string;
  now: number;
  /** Кто скрыл автора — им push не идёт. */
  mutedBy?: Set<string>;
}): string[] {
  const out: string[] = [];
  for (const userId of new Set(input.memberIds)) {
    const reason = pushSkipReason({
      userId,
      authorId: input.authorId,
      read: input.reads.get(userId),
      messageAt: input.messageAt,
      now: input.now,
      mutedAuthor: input.mutedBy?.has(userId) ?? false,
    });
    if (reason === null) out.push(userId);
  }
  return out;
}

/** Имя без фамилии: «Иван Петров» → «Иван». Пусто — пусто. */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] ?? "";
}

/** Текст сообщения в одну строку и не длиннее 40 графем (эмодзи и флаги не режутся). */
export function pushPreview(body: string | null | undefined): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim();
  return flat ? truncateGraphemes(flat, PUSH_PREVIEW_GRAPHEMES) : "";
}

export interface ChatPushPayload {
  title: string;
  body: string;
  /** Одно уведомление на фирму: новое заменяет прежнее, а не копится стопкой. */
  tag: string;
  url: string;
  companyId: string;
}

/**
 * Что увидит человек на экране блокировки. Подписи (`labels`) — уже на языке
 * получателя. В payload нет ничего, кроме этого: ни полного текста, ни имени
 * файла, ни id сообщения.
 */
export function buildChatPushPayload(input: {
  companyId: string;
  companyName: string;
  senderName: string;
  isSupport: boolean;
  body: string | null | undefined;
  attachmentKinds: string[];
  labels: { support: string; photo: string; file: string; someone: string };
}): ChatPushPayload {
  const sender = input.isSupport ? input.labels.support : firstName(input.senderName) || input.labels.someone;
  const preview = pushPreview(input.body);
  const attachment = input.attachmentKinds.length
    ? input.attachmentKinds.every((k) => k === "image")
      ? input.labels.photo
      : input.labels.file
    : "";
  const text = preview || attachment || "…";
  return {
    title: `KEPwise · ${input.companyName}`.trim(),
    body: `${sender}: ${text}`,
    tag: `chat:${input.companyId}`,
    url: `/chat?company=${encodeURIComponent(input.companyId)}`,
    companyId: input.companyId,
  };
}

/** Ответ push-сервиса «подписки больше нет» — строку удаляем сразу. */
export function isDeadSubscription(statusCode: number | null | undefined): boolean {
  return statusCode === 404 || statusCode === 410;
}

/**
 * Заголовок Topic (RFC 8030): push-сервис держит у себя только последний
 * недоставленный push с тем же топиком. ≤ 32 знака base64url — uuid без дефисов.
 */
export function pushTopic(companyId: string): string {
  return `c${companyId.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 32);
}

/** Коротко об устройстве для списка в «Настройках»: «iPhone · Safari». */
export function shortUserAgent(ua: string | null | undefined): string {
  const s = ua ?? "";
  // Оболочка iOS-приложения (Capacitor) дописывает в UA `KEPwiseApp`. На iPad WKWebView
  // представляется компьютером («Macintosh», как Safari на iPadOS) — слова «iPad» в UA
  // может не быть вовсе, а приложения для Mac у нас нет: «Macintosh» в оболочке — это iPad.
  if (/KEPwiseApp/.test(s)) return /iPad|Macintosh/.test(s) ? "KEPwise App · iPad" : "KEPwise App · iPhone";
  const device = /iPhone/.test(s)
    ? "iPhone"
    : /iPad/.test(s) || (/Macintosh/.test(s) && /Mobile/.test(s))
      ? "iPad"
      : /Android/.test(s)
        ? "Android"
        : /Windows/.test(s)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(s)
            ? "Mac"
            : /Linux/.test(s)
              ? "Linux"
              : "";
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /SamsungBrowser/.test(s)
      ? "Samsung Internet"
      : /Firefox|FxiOS/.test(s)
        ? "Firefox"
        : /Chrome|CriOS/.test(s)
          ? "Chrome"
          : /Safari/.test(s)
            ? "Safari"
            : "";
  return [device, browser].filter(Boolean).join(" · ").slice(0, 120);
}

/**
 * Адрес подписки — только push-сервиса браузера (то же правило, что
 * `push_endpoint_allowed` в 203): FCM (Chrome, Edge на Android, Samsung),
 * Mozilla autopush, Apple (Safari/iOS), Microsoft WNS (Edge на Windows).
 * Иначе рассылка слала бы запросы по любому адресу (SSRF).
 */
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*wns\.windows\.com)$/;

export function isPushServiceEndpoint(endpoint: unknown): boolean {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === "https:" && (url.port === "" || url.port === "443") && !url.username && PUSH_HOSTS.test(url.hostname);
}
