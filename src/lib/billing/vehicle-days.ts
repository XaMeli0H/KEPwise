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
  /**
   * Подписка была «Активна» на момент замера (213). Пробный период и «только
   * чтение» в счёт не идут. Нет поля (старые тесты, строка до 213) — считаем.
   */
  billable?: boolean;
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

/**
 * День, который описывает ночной замер (213). Прогон в 05:00 по Берлину меряет
 * окно «последние 24 часа» — почти целиком вчерашний день, поэтому строка
 * подписывается вчерашней датой в поясе компании. Иначе машины, сданные 30-го
 * днём, попадали в строку «1-го» и в счёт следующего месяца (прогулка 01.10).
 */
export function measuredDay(todayInTz: string): string {
  const d = new Date(`${todayInTz}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Событие исключения дня из счёта (213), как его отдаёт база. */
export interface VehicleDayEvent {
  day: string;
  action: "exclude" | "include";
  reason: string;
  created_at: string;
}

/**
 * Исключённые дни: последнее событие дня решает («не считать» → «вернуть» →
 * снова «не считать»). Значение — причина последнего исключения.
 */
export function excludedDays(events: VehicleDayEvent[]): Map<string, string> {
  const last = new Map<string, VehicleDayEvent>();
  for (const e of [...events].sort((a, b) => a.created_at.localeCompare(b.created_at))) last.set(e.day, e);
  const out = new Map<string, string>();
  for (const [day, e] of last) if (e.action === "exclude") out.set(day, e.reason);
  return out;
}

export interface BillMeasure extends MonthMeasure {
  /** Сколько измеренных дней месяца идёт в счёт (подписка «Активна», не исключён). */
  billableDays: number;
  /** Сколько дней месяца исключено платформой. */
  excludedDays: number;
}

/**
 * Мера месяца ДЛЯ СЧЁТА (решения владельца 01.10): максимум только по дням со
 * статусом «Активна» и не исключённым платформой. `counted` — машины в счёт;
 * при `billableDays = 0` счёта за месяц нет (пробный период, нет замеров).
 *
 * Строка дня описывает вчерашний день (`measuredDay`), поэтому у текущего месяца
 * «прошло» на день меньше сегодняшнего числа: 1-го числа месяц ещё не измерен.
 */
export interface BillMeasureOptions {
  /** Дни замера, исключённые платформой: день → причина. */
  excluded?: ReadonlyMap<string, string>;
  /** Первый день фирмы (пояс компании): дней до него у неё не было — не «пропуск». */
  since?: string | null;
  /**
   * Последний оплаченный день годового договора (213): эти дни уже оплачены за
   * год — в месячный счёт не идут (месяц окончания договора — только дни после).
   */
  paidThrough?: string | null;
}

/** День `YYYY-MM-DD` ± n (календарно). */
function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;
}

export function billMeasure(
  days: VehicleDay[],
  month: string,
  today: string,
  opts: BillMeasureOptions | ReadonlyMap<string, string> = {},
): BillMeasure {
  const o: BillMeasureOptions = opts instanceof Map ? { excluded: opts } : (opts as BillMeasureOptions);
  const excluded = o.excluded ?? new Map<string, string>();
  const inMonth = days
    .filter((d) => monthOf(d.day) === month && d.day < today)
    .sort((a, b) => a.day.localeCompare(b.day));
  let counted = 0;
  let peakDay: string | null = null;
  let billableDays = 0;
  let excludedCount = 0;
  for (const d of inMonth) {
    if (excluded.has(d.day)) {
      excludedCount++;
      continue;
    }
    if (d.billable === false) continue;
    if (o.paidThrough && d.day <= o.paidThrough) continue;
    billableDays++;
    if (peakDay === null || d.counted > counted) {
      counted = d.counted;
      peakDay = d.day;
    }
  }
  // «Прошло дней» — честный знаменатель для «измерено n из d»: с первого дня
  // фирмы (не с 1-го числа) и по последний день, который уже ДОЛЖЕН быть
  // измерен. Строку за вчера ночной прогон пишет в 05:00 по Берлину — до этого
  // вчерашний день ещё не пропуск, а ожидание (qa 01.10: «14 из 15» каждую ночь).
  const yesterday = shiftDay(today, -1);
  const lastOfMonth = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  // Дата появления фирмы сдвигает начало, только если она внутри месяца; и
  // знаменатель не бывает меньше числа самих замеров — данные важнее даты.
  const first = o.since && o.since > `${month}-01` && o.since <= lastOfMonth ? o.since : `${month}-01`;
  let last = lastOfMonth < yesterday ? lastOfMonth : yesterday;
  if (last === yesterday && !inMonth.some((d) => d.day === yesterday)) last = shiftDay(yesterday, -1);
  const elapsedDays = Math.max(last >= first ? daysBetween(first, last) : 0, inMonth.length);
  return {
    counted: billableDays > 0 ? counted : 0,
    measuredDays: inMonth.length,
    elapsedDays,
    peakDay,
    billableDays,
    excludedDays: excludedCount,
  };
}

/** Предыдущий месяц `YYYY-MM`. */
export function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** `YYYY-MM` строки `YYYY-MM-DD`. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}


/** Сколько дней в месяце `YYYY-MM`. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
