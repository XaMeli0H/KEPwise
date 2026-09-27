// src/lib/fuel-audit/company-fuel.ts — заправки машин локации из выписок других локаций компании.
//
// Выписку Hoyer получает ФИРМА (решение владельца 28.09) и грузит её в одну локацию, а машина
// стоит в депо. Расход машины — её одометр плюс её заправки: «Аналитика» и выгрузка «Расход
// по группам» депо брали только свои строки и видели интервалы без литров. Недостающие
// строки читаем функцией 201 `fuel_vehicle_refuels_elsewhere`: право «Топливо» здесь (или
// сервисный ключ выгрузки), только машины этой локации, только ДРУГИЕ локации — своё
// вызывающий читает сам, и одна заправка не считается дважды.
import type { createClient } from "@/lib/supabase/server";
import type { FuelProduct } from "@/types/database";

type Db = Pick<Awaited<ReturnType<typeof createClient>>, "rpc">;

export type VehicleRefuelRow = { vehicle_id: string | null; liters: number | string; product: FuelProduct; occurred_at: string };

/** Ответ функции → строки. Не массив — ошибка: неполные литры дали бы заниженный расход. */
export function parseVehicleRefuels(raw: unknown): VehicleRefuelRow[] {
  if (!Array.isArray(raw)) throw new Error("fuel-audit vehicle refuels: unexpected shape");
  return raw as VehicleRefuelRow[];
}

/** Функция принимает окно не длиннее 550 суток; режем с запасом. */
const SLICE_MS = 500 * 24 * 3600 * 1000;

/**
 * Окно [fromAt, toAt) → куски не длиннее `SLICE_MS`. «Свой период» на экране может быть
 * длиннее года, и одно окно получило бы отказ функции вместо данных.
 */
export function windowSlices(fromAt: string, toAt: string): { from: string; to: string }[] {
  const start = new Date(fromAt).getTime();
  const end = new Date(toAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const out: { from: string; to: string }[] = [];
  for (let a = start; a < end; a += SLICE_MS) {
    out.push({ from: new Date(a).toISOString(), to: new Date(Math.min(a + SLICE_MS, end)).toISOString() });
  }
  return out;
}

/** Заправки машин `orgId` за окно моментов [fromAt, toAt) из других локаций компании. */
export async function vehicleRefuelsElsewhere(db: Db, orgId: string, fromAt: string, toAt: string): Promise<VehicleRefuelRow[]> {
  const out: VehicleRefuelRow[] = [];
  for (const w of windowSlices(fromAt, toAt)) {
    const { data, error } = await db.rpc("fuel_vehicle_refuels_elsewhere", { p_org: orgId, p_from: w.from, p_to: w.to });
    if (error) throw new Error(`fuel-audit vehicle refuels: ${error.message}`);
    out.push(...parseVehicleRefuels(data));
  }
  return out;
}

/** Свои строки окна плюс строки других локаций — одним списком для интервалов расхода. */
export function mergeRefuels<T extends VehicleRefuelRow>(own: readonly T[], elsewhere: readonly VehicleRefuelRow[]): VehicleRefuelRow[] {
  return [...own, ...elsewhere];
}
