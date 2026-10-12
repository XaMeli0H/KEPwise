// Объём бака: один ввод в карточке машины, в KEPgeo он приезжает сам (спек
// 2026-10-12-tank-liters-to-kepgeo). Sprinter, Transit и Citan отдают по шине
// только проценты топлива; литры для них KEPgeo считает от объёма бака. Здесь
// — логика сверки без базы: что слать, что забирать назад, чего не трогать.
// Границы поля — в tank-range.ts, база и шлюзы — в kepgeo-tank-sync.ts.

import { KepgeoApiError, type KepgeoCall } from "./kepgeo";
import { sendableTank } from "./tank-range";

export * from "./tank-range";

/** Что у нас: машина, её объём и топливо. */
export interface TankLocal {
  vehicleId: string;
  tankLiters: number | null;
  fuelType: string | null;
}

/**
 * Что знает KEPgeo: объём из паспорта и чьё это число. `link` — прислано нами
 * по `/v1` (его мы вправе забрать), `manual` — вписано в паспорте KEPgeo
 * руками (не наше). Выведенный из показаний объём паспортом не считается.
 */
export interface TankRemote {
  id: string;
  tankLiters: number | null;
  from: "link" | "manual" | null;
}

/** Одна отправка: `null` — «заберите объём назад». */
export interface TankPush {
  vehicleId: string;
  externalId: string;
  tankLiters: number | null;
}

/** Список машин из `GET /v1/vehicles` — только то, что нужно сверке. */
export function parseTankRemote(body: unknown): TankRemote[] {
  const list = (body as { vehicles?: unknown } | null)?.vehicles;
  if (!Array.isArray(list)) return [];
  const out: TankRemote[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) continue;
    const passport =
      typeof row.tankLiters === "number" && Number.isFinite(row.tankLiters) && row.tankLitersDerived !== true
        ? row.tankLiters
        : null;
    out.push({
      id: row.id,
      tankLiters: passport,
      from: passport === null ? null : row.tankLitersFrom === "link" ? "link" : "manual",
    });
  }
  return out;
}

/**
 * План сверки. KEPwise — хозяин числа у сшитых машин: наше значение уходит в
 * KEPgeo, стёртое у нас — забирается, если прислали его мы. Вписанное в
 * KEPgeo руками пустое поле у нас не стирает: фирма могла завести объём там
 * раньше, чем здесь.
 */
export function planTankPushes(
  local: readonly TankLocal[],
  stitch: readonly { vehicleId: string; externalId: string }[],
  remote: readonly TankRemote[],
): TankPush[] {
  const localById = new Map(local.map((v) => [v.vehicleId, v]));
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const pushes: TankPush[] = [];
  for (const { vehicleId, externalId } of stitch) {
    const mine = localById.get(vehicleId);
    const theirs = remoteById.get(externalId);
    if (!mine || !theirs) continue;
    // У электромобиля бака нет: «бак» у него — батарея, и в KEPgeo она не едет.
    const want = mine.fuelType === "electric" ? null : sendableTank(mine.tankLiters);
    if (want !== null) {
      // Совпавшее число, вписанное там руками, тоже шлём: KEPgeo пометит его
      // нашим и запрёт поле — иначе его правка там разошлась бы с карточкой.
      if (theirs.tankLiters !== want || theirs.from !== "link") {
        pushes.push({ vehicleId, externalId, tankLiters: want });
      }
      continue;
    }
    // Число вне границ KEPgeo — не «пусто»: человек что-то вписал, просто оно
    // туда не пройдёт. Из-за него чужое не стираем.
    const emptyHere = mine.tankLiters == null || mine.fuelType === "electric";
    if (emptyHere && theirs.from === "link") {
      pushes.push({ vehicleId, externalId, tankLiters: null });
    }
  }
  return pushes;
}

/** Итог сверки: дошло, отклонено KEPgeo (409), не дошло (связь, 5xx). */
export interface TankSyncCounts {
  pushed: number;
  refused: number;
  failed: number;
}

/**
 * Сверка с живым KEPgeo: спросить, что он знает, и дослать расхождения.
 * `onlyVehicleId` — правка одной машины из формы: остальной парк не трогаем,
 * иначе первое сохранение после импорта слало бы десятки запросов внутри
 * действия формы. Список машин не отдали — исключение: «нечего слать» и «не
 * смогли спросить» — разные исходы, и молча путать их нельзя.
 */
export async function runTankSync(input: {
  local: readonly TankLocal[];
  stitch: readonly { vehicleId: string; externalId: string }[];
  call: KepgeoCall;
  onlyVehicleId?: string;
}): Promise<TankSyncCounts> {
  const list = await input.call("GET", "/v1/vehicles");
  if (list.status !== 200) throw new KepgeoApiError(list.status, "/v1/vehicles", list.body);
  const pushes = planTankPushes(input.local, input.stitch, parseTankRemote(list.body)).filter(
    (p) => !input.onlyVehicleId || p.vehicleId === input.onlyVehicleId,
  );
  const counts: TankSyncCounts = { pushed: 0, refused: 0, failed: 0 };
  for (const push of pushes) {
    try {
      const r = await input.call("PUT", `/v1/vehicles/${encodeURIComponent(push.externalId)}`, {
        tankLiters: push.tankLiters,
      });
      if (r.status === 200) counts.pushed += 1;
      else if (r.status === 409) counts.refused += 1;
      else counts.failed += 1;
    } catch {
      // Одна недошедшая машина не должна оставить без объёма остальные.
      counts.failed += 1;
    }
  }
  return counts;
}
