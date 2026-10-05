// Пробег парка по месяцам: чистая функция над показаниями на границах месяцев.
// Данные берёт mileage-server.ts; здесь только арифметика и пояс фирмы.

import { tzOffsetMinutes } from "@/lib/i18n/datetime";
import type { TrendMonth } from "./months";

export type EndReading = {
  /** 0 = начало первого месяца окна, i = конец months[i-1] */
  boundIndex: number;
  vehicleId: string;
  odometer: number;
  recordedAt: string; // ISO, момент записи последнего показания до границы
};

export type RpcReadingRow = { bound: string; vehicle_id: string; odometer: number; recorded_at: string };

/**
 * Строки RPC `fleet_month_end_odometers` → показания. Postgres может переформатировать
 * timestamptz ("+00" вместо "Z"), поэтому границу сопоставляем по моменту. Строка с
 * границей вне запрошенных — рассинхрон SQL и кода: тихий пропуск дал бы заниженный
 * пробег без признака, поэтому бросаем (блок покажет свою границу ошибки).
 */
export function readingsFromRpc(rows: RpcReadingRow[], bounds: string[]): EndReading[] {
  const indexByMs = new Map(bounds.map((b, i) => [new Date(b).getTime(), i]));
  return rows.map((row) => {
    const boundIndex = indexByMs.get(new Date(row.bound).getTime());
    if (boundIndex === undefined) throw new Error(`mileage_unknown_bound: ${row.bound}`);
    return { boundIndex, vehicleId: row.vehicle_id, odometer: row.odometer, recordedAt: row.recorded_at };
  });
}

export type MileageSeries = { km: (number | null)[]; dataStart: string | null };

/**
 * Месяц i лежит между bounds[i] и bounds[i+1] (bounds.length = месяцев + 1).
 * `monthLabels` — подписи "YYYY-MM" для dataStart: границы пояса фирмы — это
 * UTC-момент полуночи (для Берлина — 22:00 предыдущего дня), по ним месяц не вывести.
 * Без подписей берём месяц из самой границы (годится для UTC).
 */
export function mileageSeries(
  readings: EndReading[],
  bounds: string[],
  monthLabels?: string[],
): MileageSeries {
  const n = bounds.length - 1;
  const km: (number | null)[] = Array.from({ length: Math.max(n, 0) }, () => null);

  const byVehicle = new Map<string, Map<number, EndReading>>();
  for (const r of readings) {
    let m = byVehicle.get(r.vehicleId);
    if (!m) byVehicle.set(r.vehicleId, (m = new Map()));
    m.set(r.boundIndex, r);
  }

  const boundMs = bounds.map((b) => new Date(b).getTime());
  const add = (i: number, v: number) => {
    km[i] = (km[i] ?? 0) + v;
  };

  for (const m of byVehicle.values()) {
    let gaps = 0; // подряд идущие месяцы без единой точки, ждут закрывающей дельты
    for (let i = 0; i < n; i++) {
      const from = m.get(i);
      const to = m.get(i + 1);
      // Нет базы на начале месяца — машина в нём не считается (в парк пришла позже окна).
      if (!from || !to) {
        gaps = 0;
        continue;
      }
      // Показание на конце записано до начала месяца — в самом месяце точек не было.
      // Стоянка с новыми точками того же значения сюда не попадает: это честный 0.
      if (new Date(to.recordedAt).getTime() < boundMs[i]) {
        gaps++;
        add(i, 0); // месяц машины учтён, даже если пока 0 (пропуск в конце окна остаётся 0)
        continue;
      }
      const per = Math.max(0, to.odometer - from.odometer) / (gaps + 1);
      for (let j = i - gaps; j <= i; j++) add(j, per);
      gaps = 0;
    }
  }

  for (let i = 0; i < n; i++) if (km[i] !== null) km[i] = Math.round(km[i]!);

  const first = km.findIndex((v) => v !== null);
  const dataStart = first < 0 ? null : (monthLabels?.[first] ?? bounds[first].slice(0, 7));
  return { km, dataStart };
}

/** Полночь дня "YYYY-MM-DD" в поясе tz как момент UTC (ms). Смещение — на сам этот момент, не на «сейчас»: DST. */
function localMidnightMs(day: string, tz: string): number {
  const t0 = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
  // Первый заход даёт смещение «по UTC-полуночи», второй уточняет его на самом результате — у перехода часов они различаются.
  const t1 = t0 - tzOffsetMinutes(tz, new Date(t0)) * 60000;
  return t0 - tzOffsetMinutes(tz, new Date(t1)) * 60000;
}

const nextDay = (day: string) => {
  const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + 1));
  return d.toISOString().slice(0, 10);
};

/** monthCount + 1 границ: начало первого месяца, затем начало дня после `end` каждого месяца. */
export function monthBounds(months: TrendMonth[], tz: string): string[] {
  if (months.length === 0) return [];
  const days = [months[0].start, ...months.map((m) => nextDay(m.end))];
  return days.map((d) => new Date(localMidnightMs(d, tz)).toISOString());
}
