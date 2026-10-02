// src/lib/activity/query.ts — чтение статистики активности для кабинета.
//
// Агрегаты — функции базы из миграции 130 (гейт is_platform_admin внутри):
// на 60 человек компания копит ~180 000 строк в месяц, JS их не пережуёт.
// readAll — только лента одного человека за один день.

import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { dayBounds, onlineByUser, type DayOnline } from "./aggregate";
import type { ActivityDevice, UsageEvent } from "@/types/database";
import { splitPerf, type PerfNavRow, type PerfOpenRow, type PerfSampleRow } from "./perf-split";

export interface OnlineRow {
  user_id: string;
  full_name: string;
  organization_id: string;
  organization_name: string;
  company_id: string;
  company_name: string;
  path: string;
  device: ActivityDevice;
  last_seen_at: string;
}

export interface CompanyActivityRow {
  company_id: string;
  company_name: string;
  active_users: number;
  events: number;
  last_seen_at: string | null;
  top_paths: string[];
}

export interface TopNameRow {
  kind: "click" | "action";
  name: string;
  hits: number;
  companies: number;
  users: number;
}

export async function getOnline(): Promise<OnlineRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("activity_online");
  if (error) {
    console.error("[activity/query] online:", error.message);
    return [];
  }
  return (data ?? []) as OnlineRow[];
}

export async function getCompanies(days: number): Promise<CompanyActivityRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("activity_companies", { p_days: days });
  if (error) {
    console.error("[activity/query] companies:", error.message);
    return [];
  }
  return ((data ?? []) as CompanyActivityRow[]).map((r) => ({
    ...r,
    events: Number(r.events),
    top_paths: r.top_paths ?? [],
  }));
}

export async function getTopNames(companyId: string | null, days: number, limit = 50): Promise<TopNameRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("activity_top_names", {
    p_company: companyId,
    p_days: days,
    p_limit: limit,
  });
  if (error) {
    console.error("[activity/query] top names:", error.message);
    return [];
  }
  return ((data ?? []) as TopNameRow[]).map((r) => ({ ...r, hits: Number(r.hits) }));
}

/** Люди компании с событиями за 30 дней — для выбора человека на экране «Человек». */
export async function getPeopleOfCompany(companyId: string): Promise<{ user_id: string; full_name: string }[]> {
  const supabase = await createClient();
  // Члены компании и её депо; имена — отдельной выборкой: у organization_members
  // и profiles нет прямой связи для вложения (обе ссылаются на auth.users).
  const { data: orgs } = await supabase.from("organizations").select("id").or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  const ids = (orgs ?? []).map((o) => o.id as string);
  if (!ids.length) return [];
  const { data: members } = await supabase
    .from("organization_members")
    .select("user_id")
    .in("organization_id", ids)
    .eq("is_active", true);
  const userIds = [...new Set((members ?? []).map((m) => m.user_id as string))];
  if (!userIds.length) return [];
  const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", userIds);
  const nameOf = new Map((profiles ?? []).map((p) => [p.id as string, (p.full_name as string | null) ?? ""]));
  return userIds
    .map((user_id) => ({ user_id, full_name: nameOf.get(user_id) ?? "" }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

export async function getPersonDay(userId: string, dayIso: string): Promise<UsageEvent[]> {
  const supabase = await createClient();
  const { from, to } = dayBounds(dayIso);
  const { data, error } = await readAll<UsageEvent>((a, b) =>
    supabase
      .from("usage_events")
      .select("*")
      .eq("user_id", userId)
      .gte("created_at", from)
      .lt("created_at", to)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(a, b),
  );
  if (error) console.error("[activity/query] person day:", error.message);
  return data;
}

// ── Нагрузка (131) ──────────────────────────────────────────────────────────

export interface PerfHourRow {
  hour_start: string;
  samples: number;
  p50_nav: number | null;
  p95_nav: number | null;
  p95_ttfb: number | null;
}

export interface HealthSummary {
  db: { samples: number; p50_ms: number | null; p95_ms: number | null; failures: number } | null;
  /** Последний прогон НОЧНОГО задания (196). */
  cron: { ok: boolean; duration_ms: number; detail: Record<string, unknown>; created_at: string } | null;
  /** Прочие задания (минутный крон карты) за окно: сбои и время последнего (196). */
  otherCrons: { job: string; failures: number; last_failure_at: string | null }[];
}

export interface DbStats {
  db_bytes?: number;
  connections?: number;
  max_connections?: number;
  cache_hit?: number | null;
  storage_bytes?: number;
  storage_files?: number;
  tables?: { name: string; bytes: number }[];
  slow?: { query: string; calls: number; mean_ms: number; total_ms: number }[];
  measured_at?: string;
  error?: string;
}

/**
 * Скорость, разделённая на переходы и открытия приложения (02.10). Сырые замеры —
 * только четыре узкие колонки; замер — один на переход, не на клик, и живёт 30
 * дней, так что за неделю это тысячи строк, а не сотни тысяч, как у usage_events.
 * Права — политика «perf_samples platform reads» (131).
 */
export async function getPerfSplit(days: number): Promise<{ nav: PerfNavRow[]; open: PerfOpenRow[] }> {
  const supabase = await createClient();
  const since = new Date(Date.now() - Math.max(days, 1) * 86_400_000).toISOString();
  const { data, error } = await readAll((from, to) =>
    supabase
      .from("perf_samples")
      .select("path, device, ttfb_ms, nav_ms")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (error) { console.error("[activity/query] perf split:", error.message); return { nav: [], open: [] }; }
  return splitPerf(data as PerfSampleRow[]);
}

export async function getPerfHours(hours: number): Promise<PerfHourRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("perf_hours", { p_hours: hours });
  if (error) { console.error("[activity/query] perf hours:", error.message); return []; }
  return ((data ?? []) as PerfHourRow[]).map((r) => ({ ...r, samples: Number(r.samples) }));
}

export async function getHealth(hours: number): Promise<HealthSummary> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("health_summary", { p_hours: hours });
  if (error) { console.error("[activity/query] health:", error.message); return { db: null, cron: null, otherCrons: [] }; }
  const j = (data ?? {}) as Partial<HealthSummary> & { other_crons?: HealthSummary["otherCrons"] };
  return {
    db: j.db ?? null,
    cron: j.cron ?? null,
    otherCrons: (j.other_crons ?? []).map((c) => ({ ...c, failures: Number(c.failures) })),
  };
}

export async function getDbStats(): Promise<DbStats> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_db_stats");
  if (error) { console.error("[activity/query] db stats:", error.message); return { error: error.message }; }
  return (data ?? {}) as DbStats;
}

export interface PeakRow { day: string; peak: number; at_slot: string }
export interface AccountRow {
  user_id: string; full_name: string; email: string; company_id: string; company_name: string;
  last_sign_in_at: string | null; last_seen_at: string | null; active_minutes: number; days_active: number;
}

export async function getPeaks(days: number): Promise<PeakRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("activity_peaks", { p_days: days });
  if (error) { console.error("[activity/query] peaks:", error.message); return []; }
  return (data ?? []) as PeakRow[];
}

export async function getAccounts(days: number): Promise<AccountRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("activity_accounts", { p_days: days });
  if (error) { console.error("[activity/query] accounts:", error.message); return []; }
  return (data ?? []) as AccountRow[];
}

// ── Онлайн-время по аккаунту за конкретный день (не за период) ─────────────
//
// activity_accounts (138) считает минуты за «последние N дней» одним числом
// на весь период — этого хватало для сводки, но не отвечает на «сколько был
// онлайн вот в ЭТОТ день». Читаем presence_samples напрямую (RLS: только
// платформенный админ, политика "presence_samples platform reads", 131) и
// считаем окна в JS той же функцией onlineByUser, что и SQL в activity_accounts.
// readAll — таблица растущая (пинг раз в 10 минут на человека), одного запроса
// на 1000 строк не хватит даже на средний день.

/** Онлайн-время каждого аккаунта за один календарный день (Берлин). */
export async function getAccountsDay(dayIso: string): Promise<Map<string, DayOnline>> {
  const supabase = await createClient();
  const { from, to } = dayBounds(dayIso);
  const { data, error } = await readAll<{ user_id: string; seen_at: string }>((a, b) =>
    supabase
      .from("presence_samples")
      .select("user_id, seen_at")
      .gte("seen_at", from)
      .lt("seen_at", to)
      .order("seen_at", { ascending: true })
      .order("id", { ascending: true })
      .range(a, b),
  );
  if (error) console.error("[activity/query] accounts day:", error.message);
  return onlineByUser(data);
}

/** Онлайн-время одного человека за день — дешевле, чем тянуть всех ради одной строки (лента человека). */
export async function getUserDayOnline(userId: string, dayIso: string): Promise<DayOnline | null> {
  const supabase = await createClient();
  const { from, to } = dayBounds(dayIso);
  const { data, error } = await readAll<{ user_id: string; seen_at: string }>((a, b) =>
    supabase
      .from("presence_samples")
      .select("user_id, seen_at")
      .eq("user_id", userId)
      .gte("seen_at", from)
      .lt("seen_at", to)
      .order("seen_at", { ascending: true })
      .order("id", { ascending: true })
      .range(a, b),
  );
  if (error) console.error("[activity/query] user day online:", error.message);
  return onlineByUser(data).get(userId) ?? null;
}
