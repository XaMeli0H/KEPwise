// Замер парка компании и мера месяца — ЧИСТАЯ логика, без I/O.
//
// Тариф линейный и потолка по машинам нет: сколько машин — такой и счёт. Чтобы
// число не зависело от честности клиента, парк меряем каждый день, а за месяц
// берём МАКСИМУМ по дням. Это и закрывает главный обход: спрятать тридцать
// машин в архив перед счётом бесполезно — соседние дни всё равно их покажут, а
// чтобы занизить максимум, машины пришлось бы держать в архиве весь месяц, то
// есть вообще ими не пользоваться (архивная машина выпадает из туров, топлива,
// осмотров).
//
// Момент замера поэтому не важен, и случайное время (которого cron всё равно не
// умеет, а на Vercel Hobby нет и свободного слота) не нужно.

/** Одна строка `organization_vehicle_days`. */
export interface VehicleDay {
  day: string; // YYYY-MM-DD в поясе компании
  /** Живых (не архивных) машин на момент замера. */
  live_count: number;
  /**
   * Сколько машин сверх живых было в пике суток до замера (`counted − live_count`):
   * машины, ушедшие в архив за это окно и одновременно стоявшие в парке с
   * остальными. Имя колонки историческое (142) — до 15.09 здесь лежало просто
   * число ушедших в архив за сутки.
   */
  recent_archived_count: number;
  counted: number;
}

/**
 * Сколько машин компании идёт в зачёт за день: `live` на момент замера плюс
 * `extra` — сколько машин сверх них было в пике суток (см. `peakLiveVehicles`).
 * Сумма — это и есть пик; разложение хранится, чтобы разговор с клиентом
 * «сейчас 38, а в пике было 40» был предметным.
 */
export function countedForDay(live: number, extra: number): number {
  return Math.max(0, live) + Math.max(0, extra);
}

/** Машина как интервал жизни в парке: [created_at, archived_at). */
export interface VehicleInterval {
  created_at: string;
  /** null у живой машины; возврат из архива (`restoreVehicle`) тоже его стирает. */
  archived_at: string | null;
  is_archived: boolean;
}

export interface PeakLive {
  /** Живых на момент замера. */
  live: number;
  /** Наибольшее число машин, одновременно стоявших в парке внутри окна. */
  peak: number;
}

/**
 * Пик суток — максимум ОДНОВРЕМЕННО живых машин в окне [windowStart, windowEnd].
 *
 * До 15.09 к живым просто прибавлялись ушедшие в архив за сутки, и обычный
 * лизинговый день «утром сдали старую, вечером оформили новую» давал N+1, хотя
 * N+1 машин одновременно не было ни минуты. Теперь считаем по интервалам:
 *  – «сдали, потом завели» — интервалы не пересекаются → N;
 *  – «завели, потом сдали» — обе машины стояли в парке вместе → N+1, честно;
 *  – «архив в 02:50, замер в 03:00, возврат в 03:10» — архивная машина жила до
 *    02:50 вместе с остальными → в счёте. Если возврат случился ДО замера,
 *    `archived_at` уже стёрт и машина просто живая — тоже в счёте;
 *  – машина, заведённая и заархивированная внутри окна (ошибочный дубль, откат
 *    импорта), не считается вовсе: иначе ошибка дорожала бы клиенту на месяц.
 *
 * Архивная машина с `archived_at` раньше окна или без даты — не в парке.
 * Интервал полуоткрытый: сдали и завели в одну и ту же секунду — это N.
 */
export function peakLiveVehicles(
  vehicles: VehicleInterval[],
  windowStart: Date,
  windowEnd: Date,
): PeakLive {
  const ws = windowStart.getTime();
  const we = windowEnd.getTime();
  // [момент, +1 | −1]
  const events: [number, number][] = [];
  let live = 0;
  for (const v of vehicles) {
    const created = Date.parse(v.created_at);
    if (Number.isNaN(created)) continue;
    const start = Math.max(created, ws);
    if (!v.is_archived) {
      live++;
      events.push([Math.min(start, we), 1]);
      continue;
    }
    if (!v.archived_at) continue;
    const archived = Date.parse(v.archived_at);
    if (Number.isNaN(archived) || archived < ws) continue; // ушла до окна
    if (created >= ws) continue; // дубль или откат импорта внутри окна
    if (archived <= start) continue; // пустой интервал
    events.push([start, 1], [archived, -1]);
  }
  // По времени; на равном моменте сначала уход, потом приход (полуоткрытый интервал).
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0;
  let peak = 0;
  for (const [, delta] of events) {
    now += delta;
    if (now > peak) peak = now;
  }
  return { live, peak: Math.max(peak, live) };
}

export interface MonthMeasure {
  /** Мера месяца: максимум по измеренным дням. */
  counted: number;
  /** Сколько дней месяца измерено (прогон мог не состояться). */
  measuredDays: number;
  /** Сколько дней месяца уже прошло — с чем сравнивать measuredDays. */
  elapsedDays: number;
  /** День, на котором стоит максимум, — чтобы разговор с клиентом был предметным. */
  peakDay: string | null;
}

/** `YYYY-MM` строки `YYYY-MM-DD`. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/**
 * Мера месяца по дням. `today` — сегодняшний день в поясе компании: он задаёт,
 * сколько дней месяца уже прошло (для «измерено 27 из 30»). Дни будущего и
 * чужих месяцев игнорируются.
 */
export function monthMeasure(
  days: VehicleDay[],
  month: string,
  today: string,
): MonthMeasure {
  const inMonth = days
    .filter((d) => monthOf(d.day) === month && d.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day));
  let counted = 0;
  let peakDay: string | null = null;
  for (const d of inMonth) {
    if (d.counted > counted || peakDay === null) {
      counted = d.counted;
      peakDay = d.day;
    }
  }
  // Прошедшие дни месяца: для текущего месяца — по сегодняшнее число, для
  // прошедшего — все дни месяца.
  const elapsedDays =
    monthOf(today) === month ? Number(today.slice(8, 10)) : daysInMonth(month);
  return {
    counted: inMonth.length > 0 ? counted : 0,
    measuredDays: inMonth.length,
    elapsedDays,
    peakDay: inMonth.length > 0 ? peakDay : null,
  };
}

/** Сколько дней в месяце `YYYY-MM`. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
