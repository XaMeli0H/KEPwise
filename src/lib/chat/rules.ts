// Чат фирмы (202) — чистые правила без I/O: окна правки и удаления, пометки,
// ✓/✓✓, разделители дней в поясе фирмы, «99+», коды отказов. Их зовут и
// сервер (действия), и браузер (меню сообщения, лента) — правило одно.
//
// Окна — решение владельца 28.09: правка своего 1 час, удаление 3 часа, и
// админ удаляет чужое тоже только 3 часа. Базе они известны сами
// (`chat_edit_message`, `chat_delete_message`), здесь — чтобы меню не
// предлагало того, что база всё равно отклонит.
import { dateIn, todayIn } from "@/lib/i18n/datetime";

export const CHAT_EDIT_WINDOW_MS = 60 * 60 * 1000;
export const CHAT_DELETE_WINDOW_MS = 3 * 60 * 60 * 1000;
export const CHAT_MAX_BODY = 4000;
export const CHAT_MAX_ATTACHMENTS = 5;
/** Потолок файла в бакете: и фото после сжатия, и любой файл (В3). */
export const CHAT_FILE_MAX_BYTES = 15 * 1024 * 1024;
/** Страница ленты — 50 сообщений по курсору (created_at, id), никакого readAll. */
export const CHAT_PAGE_SIZE = 50;
/** Дозапрос после переподключения; больше — лента перечитывается с конца. */
export const CHAT_CATCHUP_LIMIT = 200;
export const CHAT_BUCKET = "chat";

export interface ChatMessageLite {
  author_id: string | null;
  created_at: string;
  deleted_at: string | null;
}

function ageMs(createdAt: string, now: number): number {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) ? now - at : Number.POSITIVE_INFINITY;
}

/** Своё, не удалённое, моложе часа. */
export function canEditMessage(m: ChatMessageLite, userId: string, now = Date.now()): boolean {
  return m.author_id === userId && !m.deleted_at && ageMs(m.created_at, now) < CHAT_EDIT_WINDOW_MS;
}

/** Своё или (у админа) чужое, не удалённое, моложе 3 часов. */
export function canDeleteMessage(m: ChatMessageLite, userId: string, isAdmin: boolean, now = Date.now()): boolean {
  if (m.deleted_at) return false;
  if (m.author_id !== userId && !isAdmin) return false;
  return ageMs(m.created_at, now) < CHAT_DELETE_WINDOW_MS;
}

/** Ключ словаря для надгробия. */
export function tombstoneKey(kind: string | null | undefined): string {
  if (kind === "admin") return "chatDeletedByAdmin";
  if (kind === "platform") return "chatDeletedByPlatform";
  if (kind === "erasure") return "chatDeletedErased";
  return "chatDeleted";
}

/**
 * Отметка под своим сообщением «как в Телеграме» (В4): ✓ — отправлено,
 * ✓✓ — дочитал хотя бы кто-то (позиция чужого «прочитано» не раньше сообщения).
 * Чужим и удалённым отметки нет.
 */
export function readMark(
  m: ChatMessageLite,
  userId: string,
  horizon: string | null | undefined,
): "sent" | "read" | null {
  if (m.author_id !== userId || m.deleted_at) return null;
  if (!horizon) return "sent";
  return Date.parse(horizon) >= Date.parse(m.created_at) ? "read" : "sent";
}

/** Число на кнопке: 1–99, дальше «99+»; ноль — без числа. */
export function unreadLabel(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return n > 99 ? "99+" : String(Math.floor(n));
}

/** День сообщения (YYYY-MM-DD) в поясе фирмы — не UTC: полночь по Берлину. */
export function messageDay(iso: string, timezone: string | null | undefined): string {
  return dateIn(iso, timezone);
}

/**
 * Подпись разделителя: «Сегодня», «Вчера» или дата. `today` — `todayIn(tz)`.
 * Возвращает либо ключ словаря, либо готовую дату «12.09.» / «12.09.2025».
 */
export function dayLabel(day: string, today: string): { key: "chatToday" | "chatYesterday" } | { date: string } {
  if (day === today) return { key: "chatToday" };
  if (day === shiftDay(today, -1)) return { key: "chatYesterday" };
  const [y, m, d] = day.split("-");
  return { date: y === today.slice(0, 4) ? `${d}.${m}.` : `${d}.${m}.${y}` };
}

/** Сегодня в поясе фирмы (обёртка ради одного места импорта в клиенте). */
export function chatToday(timezone: string | null | undefined, now = new Date()): string {
  return todayIn(timezone, now);
}

function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return t.toISOString().slice(0, 10); // дата-арифметика в UTC над календарным днём, не «сейчас»
}

export type FeedItem<T> =
  | { type: "day"; day: string }
  | { type: "unread" }
  | { type: "msg"; msg: T };

/**
 * Лента с разделителями дней и «Новые сообщения» над первым непрочитанным.
 * Сообщения — по возрастанию времени. `firstUnreadId` — id первого чужого
 * непрочитанного на момент открытия (или null).
 */
export function buildFeed<T extends { id: string; created_at: string }>(
  messages: T[],
  timezone: string | null | undefined,
  firstUnreadId: string | null,
): FeedItem<T>[] {
  const out: FeedItem<T>[] = [];
  let lastDay = "";
  for (const msg of messages) {
    const day = messageDay(msg.created_at, timezone);
    if (day !== lastDay) {
      out.push({ type: "day", day });
      lastDay = day;
    }
    if (firstUnreadId && msg.id === firstUnreadId) out.push({ type: "unread" });
    out.push({ type: "msg", msg });
  }
  return out;
}

/**
 * Первое чужое непрочитанное: позже отметки «прочитано» (или, без отметки,
 * позже дня входа в фирму — как считает `chat_unread_counts`).
 */
export function firstUnread<T extends { id: string; created_at: string; author_id: string | null; deleted_at: string | null }>(
  messages: T[],
  userId: string,
  lastReadAt: string | null,
): string | null {
  if (!lastReadAt) return null;
  const border = Date.parse(lastReadAt);
  const hit = messages.find((m) => m.author_id !== userId && !m.deleted_at && Date.parse(m.created_at) > border);
  return hit?.id ?? null;
}

/** Слить страницы ленты без повторов и по порядку (created_at, id). */
export function mergeMessages<T extends { id: string; created_at: string }>(a: T[], b: T[]): T[] {
  const byId = new Map<string, T>();
  for (const m of a) byId.set(m.id, m);
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) =>
    x.created_at === y.created_at ? x.id.localeCompare(y.id) : x.created_at < y.created_at ? -1 : 1,
  );
}

/**
 * Дозапрос после переподключения (§ 7): база отдала сообщения строго после
 * последнего известного, не больше `limit + 1`. До `limit` — вливаем в ленту;
 * больше — пропущено слишком много, и догонять дороже, чем перечитать конец:
 * лента заменяется последней страницей, а «ещё раньше» (hasMore) остаётся
 * включённым, чтобы прокрутка вверх дочитала остальное. Иначе середина
 * пропадала молча: брали последние 50, а подгрузка старых шла от самого
 * первого сообщения ленты и дыру не видела.
 */
export function catchUpPlan<T>(
  rowsAfterLastKnown: T[],
  limit = CHAT_CATCHUP_LIMIT,
): { kind: "merge"; messages: T[] } | { kind: "reload" } {
  return rowsAfterLastKnown.length > limit ? { kind: "reload" } : { kind: "merge", messages: rowsAfterLastKnown };
}

/** Коды отказов функций `chat_*` → ключ словаря. Неизвестное — общее «Ошибка». */
export const CHAT_ERROR_KEYS: Record<string, string> = {
  chat_empty: "chatErrEmpty",
  chat_too_long: "chatErrTooLong",
  chat_too_many_files: "chatErrTooManyFiles",
  chat_rate_limited: "chatErrRateLimited",
  chat_edit_window_passed: "chatErrEditWindow",
  chat_delete_window_passed: "chatErrDeleteWindow",
  chat_message_deleted: "chatErrMessageDeleted",
  chat_file_missing: "errUploadFailed",
  chat_invalid: "errValueUnsupported",
  chat_closed: "chatProviderClosed",
};

/** Код отказа из текста ошибки Postgres/PostgREST (`raise exception 'код'`). */
export function chatErrorCode(message: string | null | undefined): string {
  const msg = (message ?? "").trim();
  if (msg in CHAT_ERROR_KEYS) return msg;
  if (msg === "forbidden" || msg === "not_found") return msg;
  return "error";
}

// ── Роли и «в сети» (просьбы владельца 28.09) ──────────────────────────────

/** `support` — хост KEPwise не из этой фирмы (в сессии поддержки); свой стиль и значок. */
export type ChatRole = "owner" | "admin" | "support" | null;

/**
 * Значок у имени: владелец или админ компании. Роль приходит из членства СЕЙЧАС
 * (`chat_directory`), а не из сообщения: снятый админ теряет значок и на старых
 * сообщениях. Провайдер (поддержка) в участниках не бывает — значка у него нет.
 */
export function roleBadgeKey(role: ChatRole | undefined): "owner" | "chatRoleAdmin" | "chatSupportBadge" | null {
  if (role === "support") return "chatSupportBadge";
  if (role === "owner") return "owner";
  if (role === "admin") return "chatRoleAdmin";
  return null;
}

/**
 * Имя участника для чата. У владельца без имени в профиле (фирму часто заводят
 * на почту, без ФИО) вместо «—» стоит название фирмы, а плашка «Inhaber» рядом
 * говорит, кто это (решение владельца 16.10). У остальных пустое имя остаётся
 * пустым — экран сам рисует «—».
 */
export function memberDisplayName(name: string | null | undefined, role: ChatRole | null | undefined, companyName: string): string {
  const own = (name ?? "").trim();
  if (own) return own;
  return role === "owner" ? companyName.trim() : "";
}

/** «Недавно был» — не дольше этого после ухода. */
export const CHAT_RECENT_MS = 15 * 60_000;

export interface OnlineEntry {
  id: string;
  name: string;
  role: ChatRole;
  /** null — в сети сейчас; число — минут назад ушёл. */
  minutesAgo: number | null;
}

/**
 * Список «в сети»: только участники компании (чужой ключ присутствия — не
 * участник, не показываем), сначала те, кто в сети, потом недавно ушедшие
 * (≤ 15 мин), внутри — по имени.
 */
export function onlineList(
  members: { id: string; name: string; role?: ChatRole }[],
  online: string[],
  seen: Record<string, number>,
  now: number,
): OnlineEntry[] {
  const on = new Set(online);
  const out: OnlineEntry[] = [];
  for (const m of members) {
    if (on.has(m.id)) out.push({ id: m.id, name: m.name, role: m.role ?? null, minutesAgo: null });
    else if (seen[m.id] && now - seen[m.id] <= CHAT_RECENT_MS) {
      out.push({ id: m.id, name: m.name, role: m.role ?? null, minutesAgo: Math.max(1, Math.round((now - seen[m.id]) / 60_000)) });
    }
  }
  return out.sort((a, b) =>
    (a.minutesAgo === null) !== (b.minutesAgo === null) ? (a.minutesAgo === null ? -1 : 1) : a.name.localeCompare(b.name),
  );
}

/** Сколько участников в сети сейчас (чужие ключи не в счёт). */
export function onlineCount(members: { id: string }[], online: string[]): number {
  const on = new Set(online);
  return members.filter((m) => on.has(m.id)).length;
}

/** Инициалы для кружка: «Eval Bot» → «EB», пусто → «?». */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/**
 * Версия фото участника — имя файла в карточке (`photo-<время>.webp`). Она входит в
 * адрес аватара: сменили фото — адрес другой, и браузер не держит старое из кеша.
 */
export function avatarVersion(photoPath: string): string {
  return photoPath.split("/").pop() ?? "";
}

/** Адрес фото участника в чате (`chat/avatar/[userId]/route.ts`). */
export function chatAvatarSrc(userId: string, version: string): string {
  return `/chat/avatar/${encodeURIComponent(userId)}?v=${encodeURIComponent(version)}`;
}
