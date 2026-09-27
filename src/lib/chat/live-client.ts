"use client";

// Живой канал чата и счётчик непрочитанного — в браузере, мимо Vercel (§ 5–6, Р15).
//
// Канал. Supabase Realtime, приватный топик `chat:<company>`: база шлёт в него
// только id сообщения (`msg`) или факт «кто-то дочитал» (`read`), текст клиент
// дочитывает обычным запросом под RLS. Одно соединение на вкладку: канал
// открывается в простое после гидратации (клиент Supabase — динамическим
// импортом), закрывается через 2 минуты скрытой вкладки, при возврате —
// переподключение и событие `resync` (подписчики дочитывают пропущенное).
//
// «В сети» (Presence, просьба владельца 28.09). На тот же канал человек
// отмечается, пока вкладка KEPwise на экране (любая страница), и снимает
// отметку, как только вкладка скрыта. Отметиться может только участник
// компании (политика insert на realtime.messages, extension = 'presence'):
// провайдер со стороны (наблюдатель, сессия поддержки) канал не открывает вовсе.
// Кто ушёл при открытой вкладке — помним момент ухода (память вкладки) для
// «был(а) N мин назад»; ушедших до открытия вкладки клиент не знает.
//
// Счётчик. Один RPC `chat_unread_counts()` — по всем фирмам человека сразу
// (точка у другой фирмы в панели фирм, Р6). Цифры — в sessionStorage вкладки,
// обновление не чаще раза в минуту, как у колокольчика; событие канала о новом
// сообщении обновляет сразу (с короткой задержкой, чтобы шквал сообщений не
// стал шквалом запросов).
import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import { presenceIsActive } from "@/lib/activity/idle";

type Client = SupabaseClient;
let clientPromise: Promise<Client> | null = null;

/** Браузерный клиент Supabase, один на вкладку, загружается по требованию. */
export function chatClient(): Promise<Client> {
  if (!clientPromise) {
    clientPromise = import("@/lib/supabase/client").then((m) => m.createClient() as unknown as Client);
  }
  return clientPromise;
}

// ── Канал ────────────────────────────────────────────────────────────────────

export type ChatLiveEvent =
  | { type: "msg"; id: string; op: "insert" | "update" }
  | { type: "read" }
  /** Канал переподключился после простоя или сбоя: дочитать пропущенное. */
  | { type: "resync" };

type Listener = (e: ChatLiveEvent) => void;
type StatusListener = (connected: boolean) => void;

interface Entry {
  /** Ключ присутствия — id пользователя; без него на канал не отмечаемся. */
  presenceKey: string | null;
  tracked: boolean;
  listeners: Set<Listener>;
  status: Set<StatusListener>;
  channel: RealtimeChannel | null;
  connected: boolean;
  opening: boolean;
  everConnected: boolean;
  hideTimer: ReturnType<typeof setTimeout> | null;
}

const HIDDEN_CLOSE_MS = 2 * 60_000;
const entries = new Map<string, Entry>();

function setConnected(e: Entry, v: boolean) {
  if (e.connected === v) return;
  e.connected = v;
  for (const s of e.status) s(v);
}

async function open(companyId: string, e: Entry) {
  if (e.channel || e.opening) return;
  e.opening = true;
  try {
    const supabase = await chatClient();
    // Приватный канал проверяет права по JWT человека (политика realtime.messages).
    await supabase.realtime.setAuth();
    if (!entries.has(companyId) || e.listeners.size === 0) return;
    const channel = supabase
      .channel(`chat:${companyId}`, {
        config: { private: true, ...(e.presenceKey ? { presence: { key: e.presenceKey } } : {}) },
      })
      .on("presence", { event: "sync" }, () => {
        setOnline(companyId, Object.keys(channel.presenceState()));
      })
      .on("broadcast", { event: "msg" }, ({ payload }) => {
        const id = typeof payload?.id === "string" ? payload.id : null;
        if (!id) return;
        const op = payload?.op === "update" ? "update" : "insert";
        for (const l of e.listeners) l({ type: "msg", id, op });
      })
      .on("broadcast", { event: "read" }, () => {
        for (const l of e.listeners) l({ type: "read" });
      });
    e.channel = channel;
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        const again = e.everConnected;
        e.everConnected = true;
        setConnected(e, true);
        void syncTrack(e);
        // Переподключение после сбоя: пока канала не было, события терялись.
        if (again) for (const l of e.listeners) l({ type: "resync" });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setConnected(e, false);
      }
    });
  } catch (err) {
    console.error("[chat-live]", err instanceof Error ? err.message : err);
    setConnected(e, false);
  } finally {
    e.opening = false;
  }
}

// «В сети» — только пока человек что-то делает (27.09, то же правило, что у
// статистики, `activity/idle.ts`): окно на заднем плане компьютера браузер
// считает видимым, и человек висел «в сети» часами. Ввод возвращает отметку
// сразу, простой дольше окна снимает её (проверка раз в минуту).
let lastInputAt = typeof Date !== "undefined" ? Date.now() : 0;
let idleBound = false;
function bindIdle() {
  if (idleBound || typeof document === "undefined") return;
  idleBound = true;
  const onInput = () => {
    const wasIdle = !presenceIsActive(lastInputAt, Date.now());
    lastInputAt = Date.now();
    if (wasIdle) for (const e of entries.values()) void syncTrack(e);
  };
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "scroll"]) {
    document.addEventListener(ev, onInput, { capture: true, passive: true });
  }
  setInterval(() => {
    for (const e of entries.values()) void syncTrack(e);
  }, 60_000);
}

/** Отметка «в сети»: только с ключом, пока вкладка на экране и человек не простаивает. */
async function syncTrack(e: Entry) {
  const ch = e.channel;
  if (!ch || !e.presenceKey || !e.connected) return;
  const visible = document.visibilityState === "visible" && presenceIsActive(lastInputAt, Date.now());
  try {
    if (visible && !e.tracked) {
      e.tracked = true;
      await ch.track({ at: Date.now() });
    } else if (!visible && e.tracked) {
      e.tracked = false;
      await ch.untrack();
    }
  } catch {
    /* следующая смена видимости попробует снова */
  }
}

async function close(e: Entry) {
  const ch = e.channel;
  e.channel = null;
  e.tracked = false;
  setConnected(e, false);
  if (ch) {
    try {
      (await chatClient()).removeChannel(ch);
    } catch {
      /* канал и так закрыт */
    }
  }
}

function onVisibility() {
  for (const [companyId, e] of entries) {
    if (document.visibilityState === "visible") lastInputAt = Date.now();
    void syncTrack(e);
    if (document.visibilityState === "hidden") {
      if (!e.hideTimer) e.hideTimer = setTimeout(() => void close(e), HIDDEN_CLOSE_MS);
    } else {
      if (e.hideTimer) clearTimeout(e.hideTimer);
      e.hideTimer = null;
      if (!e.channel) {
        e.everConnected = true; // следующий SUBSCRIBED — это возврат, подписчикам нужен resync
        void open(companyId, e);
      }
    }
  }
}

let visibilityBound = false;

/**
 * Подписаться на живые события чата компании. Канал открывается в простое
 * (`requestIdleCallback`), общий на всех подписчиков вкладки. Возвращает отписку.
 */
export function subscribeChat(
  companyId: string,
  listener: Listener,
  onStatus?: StatusListener,
  opts: { presenceKey?: string } = {},
): () => void {
  let e = entries.get(companyId);
  if (!e) {
    e = {
      presenceKey: null,
      tracked: false,
      listeners: new Set(),
      status: new Set(),
      channel: null,
      connected: false,
      opening: false,
      everConnected: false,
      hideTimer: null,
    };
    entries.set(companyId, e);
  }
  if (opts.presenceKey && !e.presenceKey) e.presenceKey = opts.presenceKey;
  const entry = e;
  entry.listeners.add(listener);
  if (onStatus) {
    entry.status.add(onStatus);
    onStatus(entry.connected);
  }
  bindIdle();
  if (!visibilityBound && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
    visibilityBound = true;
  }
  const start = () => void open(companyId, entry);
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 1500);

  return () => {
    entry.listeners.delete(listener);
    if (onStatus) entry.status.delete(onStatus);
    if (entry.listeners.size === 0) {
      if (entry.hideTimer) clearTimeout(entry.hideTimer);
      entries.delete(companyId);
      void close(entry);
      setOnline(companyId, []);
    }
  };
}

// ── «В сети» ─────────────────────────────────────────────────────────────────

export interface PresenceSnapshot {
  /** Кто отмечен в канале сейчас (id пользователей). */
  online: string[];
  /** Когда ушёл тот, кого эта вкладка видела в сети (мс). */
  seen: Record<string, number>;
}

const PRESENCE_EVENT = "kw:chat-presence";
const EMPTY_PRESENCE: PresenceSnapshot = { online: [], seen: {} };
const presence = new Map<string, PresenceSnapshot>();
const seenKey = (companyId: string) => `kw-chat-seen:${companyId}`;

function readSeen(companyId: string): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(seenKey(companyId)) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

function setOnline(companyId: string, ids: string[]) {
  const prev = presence.get(companyId) ?? { online: [], seen: readSeen(companyId) };
  const online = [...new Set(ids)].sort();
  if (online.join() === prev.online.join()) return;
  const seen = { ...prev.seen };
  const now = Date.now();
  for (const id of prev.online) if (!online.includes(id)) seen[id] = now;
  for (const id of online) delete seen[id];
  try {
    sessionStorage.setItem(seenKey(companyId), JSON.stringify(seen));
  } catch {
    /* приватное окно */
  }
  presence.set(companyId, { online, seen });
  window.dispatchEvent(new Event(PRESENCE_EVENT));
}

/** Снимок «в сети» для useSyncExternalStore — один и тот же объект, пока нет перемен. */
export function presenceSnapshot(companyId: string): PresenceSnapshot {
  return presence.get(companyId) ?? EMPTY_PRESENCE;
}

export function subscribePresence(onChange: () => void): () => void {
  window.addEventListener(PRESENCE_EVENT, onChange);
  return () => window.removeEventListener(PRESENCE_EVENT, onChange);
}

// ── Непрочитанное ────────────────────────────────────────────────────────────

const FRESH_MS = 60_000;
const EVENT = "kw:chat-unread";

export interface UnreadSnapshot {
  counts: Record<string, number>;
  at: number;
}

const key = (userId: string) => `kw-chat-unread:${userId}`;

export function readUnread(userId: string): UnreadSnapshot | null {
  try {
    const raw = sessionStorage.getItem(key(userId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<UnreadSnapshot>;
    return v && typeof v.at === "number" && v.counts && typeof v.counts === "object"
      ? { counts: v.counts as Record<string, number>, at: v.at }
      : null;
  } catch {
    return null; // приватное окно — живём без памяти вкладки
  }
}

export function publishUnread(userId: string, counts: Record<string, number>) {
  try {
    sessionStorage.setItem(key(userId), JSON.stringify({ counts, at: Date.now() }));
  } catch {
    /* см. readUnread */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Экран чата дочитал фирму — точка гаснет сразу, не через минуту. */
export function clearUnread(userId: string, companyId: string) {
  const cur = readUnread(userId);
  if (!cur || !cur.counts[companyId]) return;
  publishUnread(userId, { ...cur.counts, [companyId]: 0 });
}

export function subscribeUnread(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

/** Снимок для useSyncExternalStore — строка, чтобы сравнивалось по значению. */
export function unreadRaw(userId: string): string | null {
  try {
    return sessionStorage.getItem(key(userId));
  } catch {
    return null;
  }
}

const inFlight = new Set<string>();

/** Спросить базу, если цифры старше минуты (или `force`). Сбой — остаётся прежнее. */
export async function refreshUnread(userId: string, force = false): Promise<void> {
  const cur = readUnread(userId);
  if (!force && cur && Date.now() - cur.at < FRESH_MS) return;
  if (inFlight.has(userId) || document.visibilityState !== "visible") return;
  inFlight.add(userId);
  try {
    const supabase = await chatClient();
    const { data, error } = await supabase.rpc("chat_unread_counts");
    if (error || !Array.isArray(data)) return;
    const counts: Record<string, number> = {};
    for (const row of data as { company_id: string; unread: number }[]) counts[row.company_id] = row.unread ?? 0;
    publishUnread(userId, counts);
  } catch {
    /* значок не критичен */
  } finally {
    inFlight.delete(userId);
  }
}
