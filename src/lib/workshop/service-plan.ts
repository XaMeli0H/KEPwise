// Регламент обслуживания по модели — ЧИСТАЯ логика (143).
//
// Пункт регламента принадлежит МОДЕЛИ («все Sprinter: ремень 150 000 км»), а
// точка отсчёта — машине («у этой ремень меняли на 240 000»). Отсюда срок:
// точка плюс интервал минус текущий пробег.
//
// Пороги — те же, что у «скоро ТО»: два правила для одного и того же на соседних
// экранах мы уже проходили 14.09 на страховках.
import type { ServicePlanItem, ServicePointSnapshot, VehicleServicePoint } from "@/types/database";
// Зажим конца месяца уже написан (31.08 + 6 мес. = 28.02, а не 03.03): третья
// своя версия правила разошлась бы с Marktzugang и обходом ровно так, как
// разошлись страховки 14.09.
import { addMonthsClamped } from "@/lib/marktzugang/nachweise";

/** Жёлтое, км. */
export const SERVICE_SOON_KM = 2000;
/** Красное, км. */
export const SERVICE_URGENT_KM = 500;
/** Жёлтое по времени, дней. */
export const SERVICE_SOON_DAYS = 30;
/** Красное по времени, дней. */
export const SERVICE_URGENT_DAYS = 7;

/**
 * Ключ для сравнения марки и модели: нижний регистр без неалфанумерики.
 * `normalizeMakeModel` приводит к общему виду МАРКУ, а модель только очищает от
 * дублирующей марки — «Sprinter», «Sprinter 316» и «sprinter» остались бы тремя
 * разными строками, и половина парка молча выпала бы из регламента.
 */
export function planKey(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9äöüß]/gi, "");
}

export interface VehicleLite {
  id: string;
  make: string | null;
  model: string | null;
  /** Год выпуска: по нему машина попадает в свой рестайлинг. */
  year?: number | null;
  current_odometer: number;
}

/**
 * Подходит ли пункт этой машине. Пустая модель не подходит никуда.
 *
 * Рестайлинг — диапазон годов: у пункта «Sprinter 2019+» машина 2016 года не
 * его. Год у машины не указан — пункт с диапазоном её не берёт: приписать ей
 * чужой интервал хуже, чем промолчать. Молчание при этом не должно стать
 * невидимостью: такие машины считает `coverage().withoutYear` (экран регламента)
 * и `rangedItemsWithoutYear` (карточка машины и форма ремонта). В «без точки
 * отсчёта» они НЕ попадают — пункт к ним не применяется вовсе.
 */
export function itemAppliesTo(item: ServicePlanItem, vehicle: VehicleLite): boolean {
  if (item.archived_at) return false;
  const mk = planKey(vehicle.make);
  const md = planKey(vehicle.model);
  if (!mk || !md) return false;
  if (mk !== item.make_key || md !== item.model_key) return false;
  if (item.year_from == null && item.year_to == null) return true;
  const year = vehicle.year ?? null;
  if (year == null) return false;
  if (item.year_from != null && year < item.year_from) return false;
  if (item.year_to != null && year > item.year_to) return false;
  return true;
}

/**
 * `ahead` — точка отсчёта больше текущего пробега машины. Одометр назад не
 * крутится: либо опечатка в точке, либо у машины устаревший пробег (импорт без
 * колонки даёт 0). Уверенный зелёный срок в такой ситуации — враньё, поэтому
 * отдельное состояние: не зелёное, без напоминания, видно на экране.
 */
export type DueState = "not_set" | "skipped" | "ahead" | "due";
export type DueSeverity = "green" | "yellow" | "red";

export interface DueInfo {
  state: DueState;
  /** Сколько километров осталось; отрицательное — просрочено. null — не считается. */
  kmLeft: number | null;
  /** Сколько дней осталось; отрицательное — просрочено. null — интервала нет. */
  daysLeft: number | null;
  severity: DueSeverity;
}

const NOT_DUE: Omit<DueInfo, "state"> = { kmLeft: null, daysLeft: null, severity: "green" };

/** Дата срока по месяцам: конец месяца зажимается (31.08 + 6 = 28.02). */
export function serviceDueDate(lastDoneOn: string, months: number): string {
  return addMonthsClamped(lastDoneOn, months);
}

/** Дней между двумя календарными датами (YYYY-MM-DD). */
function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}

/**
 * Срок по пункту для конкретной машины.
 *
 * Три состояния, а не два: «не задано» (точки отсчёта нет — МОЛЧИМ, молчание
 * честнее выдуманного срока) и «не применяется» (у этой машины цепь вместо
 * ремня) отличаются друг от друга и оба не дают напоминаний.
 *
 * Если у пункта есть и километры, и месяцы — берём то, что наступит раньше.
 */
export function dueFor(
  item: ServicePlanItem,
  point: VehicleServicePoint | null | undefined,
  currentOdometer: number,
  today: string,
): DueInfo {
  if (!point || point.skipped_at) {
    return { state: point?.skipped_at ? "skipped" : "not_set", ...NOT_DUE };
  }
  if (point.last_done_odometer == null) return { state: "not_set", ...NOT_DUE };
  // Ноль — законный пробег (новая машина), поэтому сравниваем соотношение, а не
  // ищем ноль: как `odometer_back` в handover-rules.
  if (point.last_done_odometer > currentOdometer) return { state: "ahead", ...NOT_DUE };

  const kmLeft = point.last_done_odometer + item.interval_km - currentOdometer;
  let daysLeft: number | null = null;
  if (item.interval_months != null && point.last_done_on) {
    daysLeft = daysBetween(serviceDueDate(point.last_done_on, item.interval_months), today);
  }

  const kmSeverity: DueSeverity =
    kmLeft <= SERVICE_URGENT_KM ? "red" : kmLeft <= SERVICE_SOON_KM ? "yellow" : "green";
  const daySeverity: DueSeverity =
    daysLeft == null
      ? "green"
      : daysLeft <= SERVICE_URGENT_DAYS
        ? "red"
        : daysLeft <= SERVICE_SOON_DAYS
          ? "yellow"
          : "green";
  const rank = { green: 0, yellow: 1, red: 2 } as const;
  const severity = rank[kmSeverity] >= rank[daySeverity] ? kmSeverity : daySeverity;

  return { state: "due", kmLeft, daysLeft, severity };
}

/** Сколько машин модели ещё без точки отсчёта — это число показываем человеку. */
export function withoutStartingPoint(
  item: ServicePlanItem,
  vehicles: VehicleLite[],
  points: VehicleServicePoint[],
): number {
  const byVehicle = new Map(points.filter((p) => p.item_id === item.id).map((p) => [p.vehicle_id, p]));
  return vehicles.filter((v) => {
    if (!itemAppliesTo(item, v)) return false;
    const p = byVehicle.get(v.id);
    return !p || (p.last_done_odometer == null && !p.skipped_at);
  }).length;
}

/** Охват пункта: сколько машин марки он покрывает и сколько мимо (другое написание модели). */
export function coverage(
  item: ServicePlanItem,
  vehicles: VehicleLite[],
): {
  matched: number;
  sameMake: number;
  otherSpellings: { model: string; count: number }[];
  /** Машины этой марки и модели без года выпуска, мимо пункта с диапазоном лет. */
  withoutYear: number;
} {
  const sameMake = vehicles.filter((v) => planKey(v.make) === item.make_key);
  const sameModel = sameMake.filter((v) => planKey(v.model) === item.model_key);
  const ranged = item.year_from != null || item.year_to != null;
  // «Подходит 3 из 3» у пункта с диапазоном лет, когда у одной из трёх года нет,
  // — ложь: пункт к ней не применяется. Считаем только тех, кого пункт берёт.
  const matched = ranged ? sameModel.filter((v) => itemAppliesTo(item, v)) : sameModel;
  const withoutYear = ranged ? sameModel.filter((v) => v.year == null).length : 0;
  const others = new Map<string, number>();
  for (const v of sameMake) {
    if (planKey(v.model) === item.model_key) continue;
    const label = (v.model ?? "").trim();
    if (!label) continue;
    others.set(label, (others.get(label) ?? 0) + 1);
  }
  return {
    matched: matched.length,
    sameMake: sameMake.length,
    otherSpellings: [...others.entries()]
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => b.count - a.count),
    withoutYear,
  };
}

/**
 * Сколько живых пунктов с диапазоном лет совпадают с машиной по марке и модели,
 * но не берут её, потому что у неё не указан год выпуска. Карточка машины и форма
 * ремонта говорят об этом прямо, вместо «для этой модели регламента нет».
 */
export function rangedItemsWithoutYear(items: ServicePlanItem[], vehicle: VehicleLite): number {
  if (vehicle.year != null) return 0;
  const mk = planKey(vehicle.make);
  const md = planKey(vehicle.model);
  if (!mk || !md) return 0;
  return items.filter(
    (i) =>
      !i.archived_at &&
      i.make_key === mk &&
      i.model_key === md &&
      (i.year_from != null || i.year_to != null),
  ).length;
}

/**
 * Сколько машин пункта сейчас красные и жёлтые. Экран регламента зовёт это дважды
 * — с текущим интервалом и с вводимым, — чтобы показать итог смены интервала ДО
 * сохранения (спек § 8): одно поле в справочнике иначе рождает стену красного.
 */
export function severityCounts(
  item: ServicePlanItem,
  vehicles: VehicleLite[],
  points: VehicleServicePoint[],
  today: string,
): { red: number; yellow: number } {
  const byVehicle = new Map(points.filter((p) => p.item_id === item.id).map((p) => [p.vehicle_id, p]));
  let red = 0;
  let yellow = 0;
  for (const v of vehicles) {
    if (!itemAppliesTo(item, v)) continue;
    const d = dueFor(item, byVehicle.get(v.id) ?? null, v.current_odometer, today);
    if (d.state !== "due") continue;
    if (d.severity === "red") red += 1;
    else if (d.severity === "yellow") yellow += 1;
  }
  return { red, yellow };
}

// ── Обратный путь ремонта (149) ─────────────────────────────────────────────
//
// Закрытый ремонт двигает точку отсчёта, и механик может ошибиться пунктом. Чтобы
// ошибку можно было откатить, ремонт хранит снимок точки ДО сдвига
// (`repairs.service_point_before`). Здесь только решения; чтение и запись — в
// `service-point-server.ts`.

/** Что из ремонта нужно точке отсчёта. */
export interface RepairPointState {
  status: string;
  service_item_id: string | null;
  odometer: number | null;
  occurred_on: string;
}

export interface RepairPointTransition {
  /** Пункт, точку которого вернуть к снимку. */
  restoreItemId: string | null;
  /** Пункт, точку которого поставить по ремонту. */
  applyItemId: string | null;
  /**
   * `fresh` — первое применение (снимок пишется); `refresh` — у закрытого ремонта
   * поправили пробег или дату: точку обновляем, только если она всё ещё от этого
   * ремонта, снимок не трогаем.
   */
  mode: "fresh" | "refresh" | null;
}

/**
 * Что сделать с точками при смене ремонта `before` → `after`.
 * `before = null` — ремонт только создан; `after = null` — ремонт удаляют.
 *
 * Правка стоимости у закрытого ремонта точку не трогает: ни пункт, ни пробег,
 * ни дата не изменились.
 */
export function repairPointTransition(
  before: RepairPointState | null,
  after: RepairPointState | null,
): RepairPointTransition {
  const beforeItem = before?.status === "done" ? before.service_item_id : null;
  const afterItem = after?.status === "done" ? after.service_item_id : null;
  const out: RepairPointTransition = { restoreItemId: null, applyItemId: null, mode: null };
  if (beforeItem && beforeItem !== afterItem) out.restoreItemId = beforeItem;
  if (afterItem && afterItem !== beforeItem) {
    out.applyItemId = afterItem;
    out.mode = "fresh";
  } else if (
    afterItem &&
    before &&
    after &&
    (before.odometer !== after.odometer || before.occurred_on !== after.occurred_on)
  ) {
    out.applyItemId = afterItem;
    out.mode = "refresh";
  }
  return out;
}

/** Снимок точки перед сдвигом. Точки не было — `existed: false`. */
export function snapshotOf(point: VehicleServicePoint | null | undefined): ServicePointSnapshot {
  if (!point) {
    return {
      existed: false,
      last_done_odometer: null,
      last_done_on: null,
      set_by_repair_id: null,
      skipped_at: null,
      skip_reason: "",
    };
  }
  return {
    existed: true,
    last_done_odometer: point.last_done_odometer,
    last_done_on: point.last_done_on,
    set_by_repair_id: point.set_by_repair_id,
    skipped_at: point.skipped_at,
    skip_reason: point.skip_reason ?? "",
  };
}

/**
 * Какой снимок записать при применении ремонта. Если точка УЖЕ стоит от этого
 * ремонта и снимок у него есть (повтор после сбоя на полпути), берём прежний:
 * иначе «до» стало бы значением, которое поставил сам ремонт, и откат вернул бы
 * ошибку, а не исходную точку.
 */
export function snapshotForApply(
  current: VehicleServicePoint | null | undefined,
  repairId: string,
  existing: ServicePointSnapshot | null | undefined,
): ServicePointSnapshot {
  if (current?.set_by_repair_id === repairId && existing) return existing;
  return snapshotOf(current);
}

export type RestoreAction =
  | { kind: "skip" }
  | { kind: "delete" }
  | {
      kind: "update";
      values: Pick<
        VehicleServicePoint,
        "last_done_odometer" | "last_done_on" | "set_by_repair_id" | "skipped_at" | "skip_reason"
      >;
    };

/**
 * Возврат точки к снимку.
 *
 * Возвращаем, только если точка всё ещё стоит от ЭТОГО ремонта: кто-то поправил
 * её руками или другой ремонт сдвинул её позже — его данные новее нашего снимка,
 * их не трогаем. Точки до ремонта не было — удаляем строку («не задано»).
 * Ссылка снимка на ремонт, которого больше нет, обнуляется.
 */
export function restoreAction(
  current: VehicleServicePoint | null | undefined,
  snapshot: ServicePointSnapshot | null | undefined,
  repairId: string,
  previousRepairExists: boolean,
): RestoreAction {
  if (!snapshot || !current || current.set_by_repair_id !== repairId) return { kind: "skip" };
  if (!snapshot.existed) return { kind: "delete" };
  return {
    kind: "update",
    values: {
      last_done_odometer: snapshot.last_done_odometer,
      last_done_on: snapshot.last_done_on,
      set_by_repair_id:
        snapshot.set_by_repair_id && snapshot.set_by_repair_id !== repairId && previousRepairExists
          ? snapshot.set_by_repair_id
          : null,
      skipped_at: snapshot.skipped_at,
      skip_reason: snapshot.skip_reason ?? "",
    },
  };
}
