// src/lib/activity/aggregate.ts — чистые преобразования для экранов статистики.
//
// Тяжёлые агрегаты (активные за N дней, топ имён, кто онлайн) считает база —
// функции activity_* из миграции 130. Здесь только то, что нужно для показа:
// подпись пути словами, группировка ленты человека по часу, границы дня по
// Берлину. Без I/O — покрыто тестами.

import type { UsageEvent } from "@/types/database";

/** Пояс владельца: все «день», «неделя», «месяц» на экранах статистики. */
export const STATS_TZ = "Europe/Berlin";

/**
 * Путь (уже с `[id]` вместо идентификаторов) → ключ i18n раздела. Неизвестный
 * путь показываем как есть: лучше сырой путь, чем «Прочее» на всё подряд.
 */
const PATH_LABEL_KEYS: [prefix: string, key: string][] = [
  ["/fleet", "fleet"],
  ["/employees", "employees"],
  ["/cards", "fcTitle"],
  ["/fuel", "fuel"],
  ["/workshop", "workshopNav"],
  ["/maintenance", "workshopNav"],
  ["/tools", "toolsNav"],
  ["/daily", "toolsDaily"],
  ["/complaints", "claims"],
  ["/inspection", "walkaround"],
  ["/scheduling", "calendarNav"],
  ["/insurance", "insTitle"],
  ["/marktzugang", "marktzugang"],
  ["/reminders", "notifications"],
  ["/settings/team", "team"],
  ["/settings/responsibilities", "responsibilities"],
  ["/settings", "settings"],
  ["/import", "importNav"],
  ["/platform", "platform"],
];

export function pathLabelKey(path: string): string | null {
  const clean = path.split("?")[0].split("#")[0];
  return PATH_LABEL_KEYS.find(([p]) => clean === p || clean.startsWith(p + "/"))?.[1] ?? null;
}

/** «link:/fleet/[id]» → «/fleet/[id]»; имя действия и текст кнопки — как есть. */
export function displayName(name: string): string {
  return name.startsWith("link:") ? name.slice(5) : name;
}

/** Границы календарного дня `dayIso` (YYYY-MM-DD) в поясе `tz`, как ISO-строки UTC. */
export function dayBounds(dayIso: string, tz = STATS_TZ): { from: string; to: string } {
  const [y, m, d] = dayIso.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d);
  // Смещение пояса в этот день: Берлин это +1 или +2 часа.
  const offsetMin = tzOffsetMinutesAt(new Date(utcMidnight), tz);
  const from = new Date(utcMidnight - offsetMin * 60_000);
  const to = new Date(from.getTime() + 86_400_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

function tzOffsetMinutesAt(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((local - at.getTime()) / 60_000);
}

/** Сегодня по поясу владельца (YYYY-MM-DD). */
export function todayInStatsTz(now = new Date(), tz = STATS_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export interface HourGroup {
  /** «09», «14» — час по поясу владельца. */
  hour: string;
  events: UsageEvent[];
}

/** Лента человека за день, сгруппированная по часу, внутри часа — по времени. */
export function groupByHour(events: UsageEvent[], tz = STATS_TZ): HourGroup[] {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hourCycle: "h23" });
  const groups = new Map<string, UsageEvent[]>();
  for (const e of [...events].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const hour = fmt.format(new Date(e.created_at));
    const list = groups.get(hour) ?? [];
    list.push(e);
    groups.set(hour, list);
  }
  return [...groups.entries()].map(([hour, list]) => ({ hour, events: list }));
}

/** Онлайн = пинг моложе двух минут; дублирует порог функции activity_online для клиентского обновления. */
export const ONLINE_WINDOW_MS = 2 * 60_000;

export function isOnline(lastSeenAt: string, now = new Date()): boolean {
  return now.getTime() - new Date(lastSeenAt).getTime() < ONLINE_WINDOW_MS;
}
