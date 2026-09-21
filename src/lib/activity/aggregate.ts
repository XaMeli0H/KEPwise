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
  ["/incidents", "incidents"],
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

/**
 * Границы календарного дня `dayIso` (YYYY-MM-DD) в поясе `tz`, как ISO-строки UTC.
 * Конец дня — локальная полночь СЛЕДУЮЩЕГО дня, а не «+24 часа»: в день
 * перевода часов сутки длятся 25 или 23 часа, и «+24» теряло час 25.10 и
 * засчитывало лишний 29.03. Соседние дни стыкуются без зазора и нахлёста.
 */
export function dayBounds(dayIso: string, tz = STATS_TZ): { from: string; to: string } {
  const [y, m, d] = dayIso.split("-").map(Number);
  const from = localMidnightUtc(y, m, d, tz);
  // Date.UTC нормализует переполнение дня сам (31 → 1 следующего месяца).
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const to = localMidnightUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), tz);
  return { from: from.toISOString(), to: to.toISOString() };
}

/**
 * Момент UTC, когда в поясе `tz` наступает полночь календарного дня y-m-d.
 * Два прохода: смещение сначала берём на UTC-полночь, затем уточняем на
 * найденный момент — на случай, если между ними лежит перевод часов.
 */
function localMidnightUtc(y: number, m: number, d: number, tz: string): Date {
  const utcMidnight = Date.UTC(y, m - 1, d);
  const firstGuess = utcMidnight - tzOffsetMinutesAt(new Date(utcMidnight), tz) * 60_000;
  const refined = utcMidnight - tzOffsetMinutesAt(new Date(firstGuess), tz) * 60_000;
  return new Date(refined);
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

/** Онлайн = пинг моложе 15 минут (пинг раз в десять); дублирует порог activity_online (131). */
export const ONLINE_WINDOW_MS = 15 * 60_000;

export function isOnline(lastSeenAt: string, now = new Date()): boolean {
  return now.getTime() - new Date(lastSeenAt).getTime() < ONLINE_WINDOW_MS;
}

// ── Онлайн за конкретный день (спек «онлайн-время по аккаунту за день») ────

export interface DayOnline {
  /** Число разных десятиминутных окон × 10 — та же сетка, что у activity_accounts (138). */
  minutes: number;
  first: string;
  last: string;
}

/**
 * Онлайн-время каждого пользователя по строкам `presence_samples` (уже
 * отфильтрованным по нужному дню на уровне запроса). Правило подсчёта минут —
 * точная копия SQL из activity_accounts (138): считаем не пинги, а число
 * РАЗНЫХ десятиминутных окон (несколько пингов в одно окно — это одно окно),
 * иначе две вкладки или переоткрытие страницы задваивают минуты. Заодно
 * запоминаем первый и последний пинг дня — для колонки «с … по …».
 */
export function onlineByUser(
  samples: { user_id: string; seen_at: string }[],
): Map<string, DayOnline> {
  const windows = new Map<string, Set<number>>();
  const bounds = new Map<string, { first: string; firstMs: number; last: string; lastMs: number }>();
  for (const s of samples) {
    const ms = new Date(s.seen_at).getTime();
    // floor(epoch_ms / 600_000) — тот же индекс окна, что floor(epoch_seconds / 600) в SQL.
    const win = Math.floor(ms / 600_000);
    const set = windows.get(s.user_id) ?? new Set<number>();
    set.add(win);
    windows.set(s.user_id, set);
    const b = bounds.get(s.user_id);
    if (!b) {
      bounds.set(s.user_id, { first: s.seen_at, firstMs: ms, last: s.seen_at, lastMs: ms });
    } else {
      if (ms < b.firstMs) { b.first = s.seen_at; b.firstMs = ms; }
      if (ms > b.lastMs) { b.last = s.seen_at; b.lastMs = ms; }
    }
  }
  const result = new Map<string, DayOnline>();
  for (const [userId, set] of windows) {
    const b = bounds.get(userId)!;
    result.set(userId, { minutes: set.size * 10, first: b.first, last: b.last });
  }
  return result;
}

/** «90» → «1 h 30 min», «40» → «40 min». Общий вид числа минут онлайна во всём кабинете. */
export function formatOnlineMinutes(min: number): string {
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

/**
 * Календарный день `dayIso` (YYYY-MM-DD) сдвинутый на `deltaDays`. Это НЕ
 * взятие «сегодня» из текущего момента в UTC (запрещённый в проекте приём) —
 * входной день уже готов заранее (`todayInStatsTz`), здесь только сдвиг даты
 * средствами `Date.UTC`, без обращения к часовому поясу и без «сейчас».
 */
/**
 * Строка — настоящий календарный день ГГГГ-ММ-ДД: 2026-08-32 и 2026-02-29 отпадают.
 * Проверка — круг через Date.UTC: несуществующий день «переезжает» на следующий
 * месяц, и y/m/d расходятся. Пояс не участвует — это разбор строки, не «сегодня».
 */
export function isCalendarDay(s: string | null | undefined): s is string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function shiftDayIso(dayIso: string, deltaDays: number): string {
  const [y, m, d] = dayIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}
