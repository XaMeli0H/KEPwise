// src/lib/inspection/extinguisher.ts
// Огнетушитель: срок следующей проверки с наклейки (211). Чистая логика без I/O —
// её держат тесты, а используют обход, карточка машины, лента напоминаний и крон push.

/** Жёлтое — за месяц: обход раз в месяц, и о сроке узнают на обходе ДО него. */
export const FX_YELLOW_DAYS = 30;
/** Красное — за неделю. */
export const FX_RED_DAYS = 7;
/** Push ответственному за автопарк — за столько дней до конца срока (решение владельца 29.09). */
export const FX_PUSH_THRESHOLDS = [30, 7, 3, 1] as const;
/**
 * Push «истёк» — один, и догоняется неделю: пропустил крон день — не теряем. Позже
 * push уже не шлём, остаётся красная строка в ленте и на машине.
 */
export const FX_EXPIRED_CATCHUP_DAYS = 7;
/** Не дальше трёх лет от обхода (проверка раз в два года; опечатка «2062» иначе глушила бы всё). */
export const FX_MAX_MONTHS_AHEAD = 36;

export type FxTone = "ok" | "yellow" | "red";

/** Последний день месяца «YYYY-MM» → «YYYY-MM-DD». */
export function monthEnd(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0));
  return d.toISOString().slice(0, 10);
}

/** «YYYY-MM-DD» (конец месяца) → { year, month } для полей формы. */
export function dueParts(due: string | null): { year: number; month: number } | null {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  return { year: Number(due.slice(0, 4)), month: Number(due.slice(5, 7)) };
}

/** «10/2026» — так же, как на наклейке. */
export function formatDueMonth(due: string): string {
  return `${due.slice(5, 7)}/${due.slice(0, 4)}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/**
 * Дней до конца срока. 0 — последний день месяца (наклейка ещё действует),
 * отрицательное — истёк.
 */
export function fxDaysLeft(due: string, today: string): number {
  return daysBetween(today, due);
}

export function fxTone(due: string | null, today: string): FxTone {
  if (!due) return "ok";
  const left = fxDaysLeft(due, today);
  if (left <= FX_RED_DAYS) return "red";
  if (left <= FX_YELLOW_DAYS) return "yellow";
  return "ok";
}

/**
 * Срок из формы: «YYYY-MM» → конец месяца, либо код отказа. Прошлое разрешено —
 * просроченная наклейка записывается как есть и сразу краснеет.
 */
export function parseFxDue(
  value: string | null | undefined,
  inspectedOn: string,
): { due: string | null } | { refusal: "errFxDueInvalid" | "errFxDueTooFar" } {
  if (value == null || value === "") return { due: null };
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m) return { refusal: "errFxDueInvalid" };
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000) return { refusal: "errFxDueInvalid" };
  const iy = Number(inspectedOn.slice(0, 4));
  const im = Number(inspectedOn.slice(5, 7));
  if ((year - iy) * 12 + (month - im) > FX_MAX_MONTHS_AHEAD) return { refusal: "errFxDueTooFar" };
  return { due: monthEnd(year, month) };
}

export type FxRound = {
  vehicle_id: string;
  equipment: Record<string, unknown> | null;
  fire_extinguisher_due: string | null;
};

/**
 * Текущий срок машины по её живым обходам, НОВЫЕ СВЕРХУ (inspected_on, затем
 * created_at по убыванию). Правило прогулки 29.09:
 *   - огнетушитель в последнем обходе не отмечен — его в машине нет: срока нет,
 *     напоминаний нет (иначе снятая галочка не останавливала бы красный баннер);
 *   - отмечен с датой — это и есть срок;
 *   - отмечен без даты — «наклейку не переписывали», смотрим обход раньше.
 */
export function currentFxDue(roundsNewestFirst: readonly FxRound[]): string | null {
  for (const r of roundsNewestFirst) {
    if (r.equipment?.fire_extinguisher !== true) return null;
    if (r.fire_extinguisher_due) return r.fire_extinguisher_due;
  }
  return null;
}

/** То же по всем машинам сразу: строки обходов всей фирмы, новые сверху. */
export function currentFxDueByVehicle(roundsNewestFirst: readonly FxRound[]): Map<string, string> {
  const byVehicle = new Map<string, FxRound[]>();
  for (const r of roundsNewestFirst) {
    const list = byVehicle.get(r.vehicle_id) ?? [];
    list.push(r);
    byVehicle.set(r.vehicle_id, list);
  }
  const out = new Map<string, string>();
  for (const [vehicleId, rounds] of byVehicle) {
    const due = currentFxDue(rounds);
    if (due) out.set(vehicleId, due);
  }
  return out;
}

export type FxPushStep = (typeof FX_PUSH_THRESHOLDS)[number] | "expired";

/**
 * Какой push положен сегодня и какие пороги уже неактуальны. Пропущенный день или
 * дата, внесённая за 5 дней до конца, не должны выдать три push разом: шлём только
 * самый узкий пройденный порог, остальные помечаем «пропущено».
 */
export function fxPushPlan(daysLeft: number): { send: FxPushStep | null; skip: FxPushStep[] } {
  if (daysLeft < 0) {
    return daysLeft >= -FX_EXPIRED_CATCHUP_DAYS
      ? { send: "expired", skip: [...FX_PUSH_THRESHOLDS] }
      : { send: null, skip: [...FX_PUSH_THRESHOLDS, "expired"] };
  }
  const crossed = FX_PUSH_THRESHOLDS.filter((t) => daysLeft <= t);
  if (crossed.length === 0) return { send: null, skip: [] };
  const tightest = crossed[crossed.length - 1];
  return { send: tightest, skip: crossed.filter((t) => t !== tightest) };
}

/** Ключ журнала push: новая наклейка — новая серия. */
export function fxPushKey(vehicleId: string, due: string, step: FxPushStep): string {
  return `fx:${vehicleId}:${due}:${step}`;
}
