// src/lib/activity/track-server.ts — серверная сторона журнала активности:
// разбор тела /api/track и запись `action` из server actions.
//
// trackAction пишет сервисным клиентом (вне RLS клиента) и НИКОГДА не кидает:
// сбор статистики не должен ломать работу человека. Платформенные аккаунты не
// считаем в любом режиме — иначе владелец портит себе цифры.

import { createAdminClient } from "@/lib/supabase/admin";
import type { SessionContext } from "@/types/database";
import type { ActivityDevice } from "./names";
import type { ActivityEvent, ActivityKind } from "./queue";

export const TRACK_LIMITS = {
  events: 50,
  perf: 10,
  perfMaxMs: 120_000,
  name: 80,
  path: 160,
  metaBytes: 500,
} as const;

const KINDS: readonly ActivityKind[] = ["view", "click", "action"];
const DEVICES: readonly ActivityDevice[] = ["phone", "desktop"];

export interface PerfSample {
  path: string;
  device: ActivityDevice;
  ttfb_ms: number | null;
  lcp_ms: number | null;
  nav_ms: number;
}

export interface TrackBody {
  /** leaving — отметка ухода: промежуток после неё в онлайн не входит (219). */
  presence: { path: string; device: ActivityDevice; leaving: boolean } | null;
  events: ActivityEvent[];
  /** Замеры скорости (131): TTFB/LCP при полной загрузке, длительность перехода внутри. */
  perf: PerfSample[];
}

function msOf(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > TRACK_LIMITS.perfMaxMs) return null;
  return Math.round(v);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isDevice(v: unknown): v is ActivityDevice {
  return typeof v === "string" && (DEVICES as readonly string[]).includes(v);
}

function pathOf(v: unknown): string | null {
  if (typeof v !== "string" || v.length > TRACK_LIMITS.path) return null;
  return v || "/";
}

function metaOf(v: unknown): Record<string, unknown> {
  if (!isRecord(v)) return {};
  try {
    return JSON.stringify(v).length <= TRACK_LIMITS.metaBytes ? v : {};
  } catch {
    return {};
  }
}

/**
 * Тело запроса → проверенные данные. Невалидное событие пропускается,
 * лишние (сверх 50) отбрасываются молча. null — тело вовсе не объект.
 */
export function parseTrackBody(raw: unknown): TrackBody | null {
  if (!isRecord(raw)) return null;
  let presence: TrackBody["presence"] = null;
  if (isRecord(raw.presence)) {
    const path = pathOf(raw.presence.path);
    if (path && isDevice(raw.presence.device)) {
      presence = { path, device: raw.presence.device, leaving: raw.presence.leaving === true };
    }
  }
  const events: ActivityEvent[] = [];
  if (Array.isArray(raw.events)) {
    for (const item of raw.events.slice(0, TRACK_LIMITS.events)) {
      if (!isRecord(item)) continue;
      const { kind, name, device } = item;
      const path = pathOf(item.path);
      if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) continue;
      if (typeof name !== "string" || !name.trim() || name.length > TRACK_LIMITS.name) continue;
      if (!path || !isDevice(device)) continue;
      events.push({ kind: kind as ActivityKind, name, path, device, meta: metaOf(item.meta) });
    }
  }
  const perf: PerfSample[] = [];
  if (Array.isArray(raw.perf)) {
    for (const item of raw.perf.slice(0, TRACK_LIMITS.perf)) {
      if (!isRecord(item)) continue;
      const path = pathOf(item.path);
      const nav = msOf(item.nav_ms);
      if (!path || !isDevice(item.device) || nav == null) continue;
      perf.push({ path, device: item.device, ttfb_ms: msOf(item.ttfb_ms), lcp_ms: msOf(item.lcp_ms), nav_ms: nav });
    }
  }
  return { presence, events, perf };
}

/** Проба «функция → база» (131): каждый двадцатый запрос, сервисным клиентом, никогда не кидает. */
export async function recordDbRoundtrip(durationMs: number, ok: boolean, sampleEvery = 20): Promise<void> {
  if (Math.floor(Math.random() * sampleEvery) !== 0) return;
  try {
    const { error } = await createAdminClient()
      .from("health_samples")
      .insert({ kind: "db_roundtrip", ok, duration_ms: Math.max(0, Math.round(durationMs)), detail: {} });
    if (error) console.error("[activity] health sample failed:", error.message);
  } catch (e) {
    console.error("[activity] health sample failed:", e instanceof Error ? e.message : String(e));
  }
}

/**
 * Результат ночного крона в журнал здоровья (131). Возвращает id строки, чтобы
 * телематика, идущая последней, дописала свой итог в ту же строку
 * (`updateCronRun`): запись прогона делается ДО телематики и переживает её
 * гибель по maxDuration (аудит 27.09, M3). Никогда не кидает.
 */
export async function recordCronRun(
  ok: boolean,
  durationMs: number,
  detail: Record<string, unknown>,
): Promise<string | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("health_samples")
      .insert({ kind: "cron", ok, duration_ms: Math.max(0, Math.round(durationMs)), detail })
      .select("id")
      .single();
    if (error) {
      console.error("[activity] cron sample failed:", error.message);
      return null;
    }
    return (data?.id as string | undefined) ?? null;
  } catch (e) {
    console.error("[activity] cron sample failed:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Дописать итог в уже записанный прогон крона. Нет id — пишем новую строку. Никогда не кидает. */
export async function updateCronRun(
  id: string | null,
  ok: boolean,
  durationMs: number,
  detail: Record<string, unknown>,
): Promise<void> {
  if (!id) {
    await recordCronRun(ok, durationMs, detail);
    return;
  }
  try {
    const { error } = await createAdminClient()
      .from("health_samples")
      .update({ ok, duration_ms: Math.max(0, Math.round(durationMs)), detail })
      .eq("id", id);
    if (error) console.error("[activity] cron sample update failed:", error.message);
  } catch (e) {
    console.error("[activity] cron sample update failed:", e instanceof Error ? e.message : String(e));
  }
}

export type ActionResult = "ok" | `error:${string}`;

/**
 * Результат для trackAction из кода ошибки действия. В meta уходит только
 * код словаря; сообщение базы или хранилища («Key (number)=(482941)…») —
 * не код, оно сворачивается в `error:db`.
 */
export function errorResult(code: string | null | undefined): ActionResult {
  return `error:${code && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(code) ? code : "db"}`;
}

/**
 * Событие `action` от server action: имя функции и результат. Сервисный
 * клиент, вне RLS. Платформенный аккаунт и вызов без организации — тишина.
 */
export async function trackAction(
  session: SessionContext | null,
  name: string,
  result: ActionResult,
): Promise<void> {
  if (!session?.organization || session.isPlatformAdmin) return;
  // Публичное демо (212) — не клиент, в статистику не пишем.
  if (session.organization.is_demo) return;
  try {
    const { error } = await createAdminClient().from("usage_events").insert({
      organization_id: session.organization.id,
      company_id: session.company?.id ?? session.organization.id,
      user_id: session.userId,
      kind: "action",
      name: name.slice(0, TRACK_LIMITS.name),
      path: name.slice(0, TRACK_LIMITS.path),
      device: "desktop",
      meta: { result },
    });
    if (error) console.error("[activity] trackAction failed:", error.message);
  } catch (e) {
    console.error("[activity] trackAction failed:", e instanceof Error ? e.message : String(e));
  }
}
