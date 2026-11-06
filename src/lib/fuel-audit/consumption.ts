// src/lib/fuel-audit/consumption.ts — расход машины по интервалам одометра, § 5.3 спека.
// Чистая логика: точки одометра приходят уже отсортированными и без аннулированных
// (это делает вызывающий, у него есть доступ к БД и полю voided_at) — здесь мы просто
// режем время между соседними точками на интервалы и раскладываем заправки по ним.
import { isUsableReading, kmDriven, litersPer100 } from "@/lib/fuel/calc";
import type { FuelProduct } from "@/types/database";

export type OdoPoint = { recordedAt: string; odometer: number; source: string };
export type FuelRow = { occurredAt: string; liters: number; product: FuelProduct };

export type IntervalProduct = {
  product: FuelProduct;
  liters: number; // сумма заправок продукта в (from, to]
  consumption: number | null; // л/100 км, null при km <= 0
};

export type Interval = {
  from: string; // ISO момент точки a
  to: string; // ISO момент точки b
  km: number; // b.odo − a.odo, может быть <= 0 (мусор в показаниях — забота правила P)
  days: number; // точные сутки (дробные, миллисекунды / 86 400 000) — НЕ календарные
  byProduct: IntervalProduct[]; // пусто, если в окне не заправлялись
};

const MS_PER_DAY = 86_400_000;

/**
 * Точки по одной машине, отсортированные по времени; аннулированные исключает вызывающий.
 * Интервал создаётся для КАЖДОЙ пары соседних точек, в том числе когда заправок в окне
 * не было вовсе: правило P ловит «показание не растёт», а этот дефект от заправок не
 * зависит — на пустом промежутке опечатка в одометре видна как раз лучше всего.
 * Заправка попадает в интервал по правилу a.recordedAt < occurredAt <= b.recordedAt
 * (§ 5.3) — граница полуоткрытая, чтобы одна заправка не задваивалась на стыке двух
 * интервалов. Первая точка машины расход не даёт, заправки до неё — «без расхода».
 */
export function buildIntervals(points: OdoPoint[], rows: FuelRow[]): Interval[] {
  const intervals: Interval[] = [];
  // Точка «0 км» — не показание, а пустое поле, записанное передачей авто до 169.
  // Оставить её в цепочке хуже, чем выбросить: интервал ДО неё уходит в минус, а
  // интервал ПОСЛЕ приписывает машине весь её пробег за одни сутки — и правило P
  // с правилом N считают по этим числам. Для расчёта такой точки просто нет.
  const usable = points.filter((p) => isUsableReading(p.odometer));

  for (let i = 1; i < usable.length; i++) {
    const a = usable[i - 1];
    const b = usable[i];
    const aTime = Date.parse(a.recordedAt);
    const bTime = Date.parse(b.recordedAt);

    const litersByProduct = new Map<FuelProduct, number>();
    for (const row of rows) {
      const t = Date.parse(row.occurredAt);
      if (t > aTime && t <= bTime) {
        litersByProduct.set(row.product, (litersByProduct.get(row.product) ?? 0) + row.liters);
      }
    }

    const km = b.odometer - a.odometer;
    // Точные сутки, не календарные: организация живёт в Europe/Berlin, и точка,
    // снятая в 00:30 по Берлину, — это ещё предыдущая дата по UTC. Календарная
    // разница дат "плавает" на целые сутки в зависимости от времени снятия, а порог
    // p_min_days и пропорция в consumptionForPeriod должны быть от часового пояса
    // независимы — поэтому просто миллисекунды, без округления и привязки к полуночи.
    const days = (bTime - aTime) / MS_PER_DAY;
    // km<=0 не проверяем второй раз вручную — kmDriven уже знает это правило
    // (не дублируем условие "km <= 0 → без расхода").
    const drivenKm = kmDriven(b.odometer, a.odometer);

    const byProduct: IntervalProduct[] = Array.from(litersByProduct, ([product, liters]) => ({
      product,
      liters,
      consumption: litersPer100(liters, drivenKm),
    }));

    intervals.push({ from: a.recordedAt, to: b.recordedAt, km, days, byProduct });
  }

  return intervals;
}

/**
 * Отрезки для РАСХОДА (05.11, прод: KW BL 40 и KW BL 89 — акты 20–21.10 повторили пробег 01.10,
 * верного числа нет). Отрезок с 0 км — повтор прежнего показания, а не «машина стояла с
 * заправками»: его литры и дни приклеиваются к следующему отрезку с настоящим пробегом, и
 * средний расход «до следующего настоящего показания» честный. Хвост из таких отрезков, после
 * которого настоящего показания ещё нет, в расход не идёт: километров у его литров нет.
 *
 * Сами отрезки (`buildIntervals`) не меняются: находка «показание не растёт» (правило P,
 * решение 30) по-прежнему видит 0 км — именно она показывает, что акт повторил старое число.
 * Без склейки та же пара точек давала 551 л/100 км в половине месяца (пропорция по дням от
 * отрезка «0 км» с литрами) и расход ниже всякой нормы в месяце, где пробег наконец снят.
 */
export function consumptionIntervals(intervals: Interval[]): Interval[] {
  const out: Interval[] = [];
  let pending: Interval[] = [];
  for (const iv of intervals) {
    if (iv.km === 0) {
      pending.push(iv);
      continue;
    }
    out.push(pending.length ? mergeIntervals([...pending, iv]) : iv);
    pending = [];
  }
  return out;
}

function mergeIntervals(parts: Interval[]): Interval {
  const liters = new Map<FuelProduct, number>();
  for (const p of parts) for (const b of p.byProduct) liters.set(b.product, (liters.get(b.product) ?? 0) + b.liters);
  const km = parts.reduce((sum, p) => sum + p.km, 0);
  const driven = km > 0 ? km : null;
  return {
    from: parts[0].from,
    to: parts[parts.length - 1].to,
    km,
    days: parts.reduce((sum, p) => sum + p.days, 0),
    byProduct: Array.from(liters, ([product, l]) => ({ product, liters: l, consumption: litersPer100(l, driven) })),
  };
}

export type PeriodConsumption = {
  km: number;
  liters: number;
  consumption: number | null;
  estimated: boolean;
};

/**
 * Расход за произвольный период по продукту. Если период не совпадает с границами
 * интервалов (обычный случай — период аудита режется по датам счёта, а не по обходам
 * одометра), берём пропорцию от точного пересечения по времени и ставим
 * `estimated: true` — UI обязан показать «≈».
 *
 * Интервал без заправок этого продукта (пустой `byProduct`) добавляет в сумму только
 * километраж, а не литры: машина всё равно ехала эти километры, даже если, скажем,
 * AdBlue в этом окне не покупали — без этого км расход AdBlue считался бы только по
 * узким окнам дозаправки и был бы завышен. Но такой км-вклад учитывается лишь тогда,
 * когда продукт вообще встречается в периоде хоть в одном интервале — иначе «машина
 * этим продуктом не пользуется» и результат должен быть null, а не ложный ноль.
 */
export function consumptionForPeriod(
  intervals: Interval[],
  product: FuelProduct,
  from: string,
  to: string,
): PeriodConsumption | null {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);

  // Повторы прежнего пробега склеены со следующим настоящим показанием (05.11).
  const overlaps = consumptionIntervals(intervals)
    .map((interval) => {
      const ivFrom = Date.parse(interval.from);
      const ivTo = Date.parse(interval.to);
      const overlapFrom = Math.max(fromMs, ivFrom);
      const overlapTo = Math.min(toMs, ivTo);
      return { interval, ivFrom, ivTo, overlapFrom, overlapTo };
    })
    .filter(({ overlapFrom, overlapTo }) => overlapTo > overlapFrom);

  const productSeen = overlaps.some(({ interval }) =>
    interval.byProduct.some((p) => p.product === product),
  );
  if (!productSeen) return null;

  let km = 0;
  let liters = 0;
  let estimated = false;
  let coveredMs = 0;

  for (const { interval, ivFrom, ivTo, overlapFrom, overlapTo } of overlaps) {
    const exactMatch = overlapFrom === ivFrom && overlapTo === ivTo;
    if (!exactMatch) estimated = true;
    coveredMs += overlapTo - overlapFrom;

    const ivDurationMs = ivTo - ivFrom;
    const fraction = exactMatch ? 1 : ivDurationMs > 0 ? (overlapTo - overlapFrom) / ivDurationMs : 1;

    km += interval.km * fraction;
    const entry = interval.byProduct.find((p) => p.product === product);
    liters += (entry?.liters ?? 0) * fraction;
  }

  // Точки могут не покрывать период целиком: аудит за 16–30 сентября, а обход одометра
  // за сентябрь ещё не делали — цепочка интервалов обрывается в середине. Числа тогда
  // посчитаны по части периода, и называть их точными нельзя: каждый интервал по
  // отдельности совпал с границей, а период — нет. Это самый частый случай этого модуля.
  const periodMs = toMs - fromMs;
  if (periodMs > 0 && coveredMs < periodMs) estimated = true;

  return { km, liters, consumption: litersPer100(liters, km), estimated };
}
