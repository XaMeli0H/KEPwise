// src/lib/fuel-audit/expected-km.ts — сколько километров машина ДОЛЖНА была проехать
// за период, § 5.7 спека и решение 43.
//
// Чистая арифметика: дни приносит вызывающий (`buildDriverDays` из
// plan-attribution.ts): тур — машине, на которой он ехал, плюс дни по норме без
// тура (курьер без тура, `flex`). Замены, FLEX, отпуска и архивные туры там уже
// учтены, здесь только складывание.
//
// Ожидание — это знаменатель обвинения. Правило K срабатывает, когда факт ВЫШЕ
// ожидания, поэтому ошибка вверх и ошибка вниз стоят разного:
//   — завышенное ожидание ПРЯЧЕТ настоящий перепробег, и никто об этом не узнает
//     (тихий отказ: находок нет, экран зелёный, литры уходят);
//   — заниженное даёт упрёк человеку, которого не в чем упрекнуть.
// Отсюда два правила этого файла: день считается, только когда известны ОБА
// числа (норма тура и километры водителя вне тура), и день, когда развозки не
// было, в ожидание не добавляется вовсе.

/** День плана по ОДНОЙ машине: кто вёл её тур и с какими числами. */
export type DriverDay = {
  /** ISO-дата, «2026-10-01». */
  day: string;
  /** Эффективный водитель дня; `null` — в этот день тур никто не вёл. */
  employeeId: string | null;
  /** `tours.km_norm` — круг депо→район→депо; `null` — норма не задана. */
  tourKmNorm: number | null;
  /** `employees.extra_km`; `0` — законный ноль, `null` — не заполнено (решение 49). */
  extraKm: number | null;
  /** День по норме без тура (286): `tourKmNorm` — норма локации машины, `extraKm` — 0. */
  flex?: boolean;
};

/** Сколько дней и километров пришлось на одного водителя — «с кем разговаривать». */
export type DriverShare = { employeeId: string; days: number; km: number };

export type ExpectedKm = {
  /** Сумма ожидания по дням, км. */
  km: number;
  /** Календарных дней, попавших в расчёт. */
  days: number;
  /** Дней без нормы, без `extra_km` или без водителя — считать их было нечем. */
  skipped: number;
  /** Праздничных дней периода: из ожидания вычтены, пропуском НЕ считаются. */
  holidays: number;
  /** Раскладка по водителям, сверху — кто наездил больше (решение 43). */
  byDriver: DriverShare[];
  /** Посчитанных дней, взятых по норме без тура. */
  flexDays: number;
  /** Норма этих дней; `null`, когда `flexDays` = 0. */
  flexNorm: number | null;
};

/**
 * Ожидаемый пробег за период.
 *
 * Праздники. `planDays` знает про воскресенья и рабочую субботу, но про
 * праздники земли — нет, а развозки в них нет. Не вычесть праздник значит
 * прибавить к ожиданию целый круг, которого не было, и тем самым СПРЯТАТЬ
 * перепробег. Карта приходит параметром и законно бывает пустой: земля
 * организации не задана — тогда не вычитается ни один день, и это честно
 * (тот же порядок, что у правила A5, решение 37).
 *
 * `null` вместо числа — когда считать не из чего:
 *   — ни одного дня с обоими числами: ожидание «0 км» сделало бы находкой любой
 *     пробег, ведь факт всегда больше нуля;
 *   — дней без данных БОЛЬШЕ, чем с данными: ожидание по трём дням из десяти —
 *     это не ожидание, а треть его, и разница ушла бы в «перепробег».
 */
export function expectedKm(
  days: readonly DriverDay[],
  holidays: ReadonlyMap<string, string> = new Map(),
): ExpectedKm | null {
  // Ключ — день И водитель: у сотрудника бывает несколько туров (правило
  // «водитель — якорь»), и в такой день нормы складываются, а километры вне
  // тура добавляются ОДИН раз — человек не ездит домой дважды.
  const byDayDriver = new Map<string, { day: string; employeeId: string | null; rows: DriverDay[] }>();
  const holidayDays = new Set<string>();
  for (const d of days) {
    if (holidays.size > 0 && holidays.has(d.day)) {
      holidayDays.add(d.day);
      continue;
    }
    const key = `${d.day}|${d.employeeId ?? ""}`;
    const entry = byDayDriver.get(key) ?? { day: d.day, employeeId: d.employeeId, rows: [] };
    entry.rows.push(d);
    byDayDriver.set(key, entry);
  }

  const counted = new Set<string>();
  const flexCounted = new Set<string>();
  let flexNorm: number | null = null;
  const skipped = new Set<string>();
  const shares = new Map<string, DriverShare>();
  let km = 0;

  for (const entry of byDayDriver.values()) {
    const extra = entry.rows.find((r) => r.extraKm !== null)?.extraKm ?? null;
    const norms = entry.rows.map((r) => r.tourKmNorm);
    const employeeId = entry.employeeId;
    // Нужны ОБА числа и водитель: иначе день не считается вовсе (§ 5.7).
    if (employeeId === null || extra === null || norms.some((n) => n === null)) {
      skipped.add(entry.day);
      continue;
    }
    // Нормы здесь уже все заданы (проверка выше), но тип массива об этом не
    // знает: накопитель объявляем числом явно, а не приводим элементы.
    const dayKm = norms.reduce<number>((sum, n) => sum + (n ?? 0), 0) + extra;
    km += dayKm;
    counted.add(entry.day);
    const flexRow = entry.rows.find((r) => r.flex);
    if (flexRow) {
      flexCounted.add(entry.day);
      flexNorm ??= flexRow.tourKmNorm;
    }
    const share = shares.get(employeeId) ?? { employeeId, days: 0, km: 0 };
    share.days += 1;
    share.km += dayKm;
    shares.set(employeeId, share);
  }

  // День, в котором у одного тура норма есть, а у другого нет, уже попал в
  // `skipped`; убираем его оттуда, только если ДРУГОЙ водитель того же дня дал
  // полное число, — иначе один и тот же день считался бы и так и так.
  for (const day of counted) skipped.delete(day);

  if (counted.size === 0 || skipped.size > counted.size) return null;

  return {
    km,
    days: counted.size,
    skipped: skipped.size,
    holidays: holidayDays.size,
    flexDays: flexCounted.size,
    flexNorm: flexCounted.size > 0 ? flexNorm : null,
    byDriver: [...shares.values()].sort((a, b) => b.km - a.km || a.employeeId.localeCompare(b.employeeId)),
  };
}

/**
 * Раскладка по водителям в строку для `details` находки: `«emp:дни:км»` через
 * точку с запятой. В `details` живут только строки и числа (движок не хранит
 * структуры), а имён здесь нет намеренно — сотрудника переименуют, уволят и
 * вычеркнут по ст. 17 DSGVO, а находка останется годами.
 */
export function packDriverShares(shares: readonly DriverShare[]): string {
  return shares.map((s) => `${s.employeeId}:${s.days}:${Math.round(s.km)}`).join(";");
}

/** Обратная операция для экрана: строка из `details` → раскладка. */
export function unpackDriverShares(raw: string): DriverShare[] {
  return raw
    .split(";")
    .map((part) => part.split(":"))
    .filter((p) => p.length === 3 && p[0])
    .map(([employeeId, days, km]) => ({ employeeId, days: Number(days) || 0, km: Number(km) || 0 }));
}
