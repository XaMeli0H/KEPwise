// Чистая логика карты: состояние точки, сшивка с парком, порядок списка.
// Без I/O — всё, что здесь решается, проверяется тестами, а не глазами на карте.
//
// Точки приходят из своей таблицы `vehicle_positions` (179): крон раз в минуту
// кладёт туда последнюю точку каждой машины провайдера и при записи сшивает её
// с нашим парком по госномеру. Здесь сшивка повторяется по тем же правилам,
// чтобы объяснить человеку, ПОЧЕМУ точка без машины или машина без точки:
// таблица хранит `vehicle_id`, а не причину его отсутствия.
//
// Почему сшиваем по ГОСНОМЕРУ, а не по `vehicle_telematics_map.external_id`:
// та связка досталась от эпохи, когда id был IMEI, и для части парка её ещё
// не перевели на `veh_N`. Номер печатают обе стороны, он у машины один, и по
// нему сшивка работает без этого долга.

import { comparePlates } from "@/lib/fleet/sort";
import { parseCan, type VehicleCan } from "./can";

/**
 * Пороги — свои, не `FRESH_HOURS` из пробегов. Они выведены из конфига
 * трекера (Telematic, docs/fmc150-config.md): в движении запись раз в 60 с,
 * на стоянке — раз в час (с конфига v5, 04.10; до него не было вовсе). Крон
 * (`keepStopMoment`) хранит у стоящей машины момент остановки, а часовую
 * отметку кладёт в `last_update_at`. Отсюда:
 *
 *  - едущая машина, от которой нет замера MOVING_SILENCE_MIN, — `stale`:
 *    трекер замолчал в поездке;
 *  - у стоящей машины время замера — момент остановки, и его возраст сам
 *    по себе ничего не значит;
 *  - от трекера ничего (ни замера, ни отметки) дольше LONG_SILENCE_HOURS
 *    (72 ч, решение владельца 28.09) — `silentLong`. Живой трекер на
 *    стоянке остаётся «стоит с …» сколько угодно: выходные и праздники —
 *    обычная стоянка.
 *
 * Слов «нет связи» / «offline» клиент не видит НИКОГДА (решение владельца
 * 28.09): FMC150 на стоянке по замыслу не пишет, Traccar через 10 минут
 * зовёт его offline, и честная стоянка пугала людей. Как точку назвать —
 * решает `pointLook`: стоит, едет или нейтральное «нет свежих данных с …».
 */
export const MOVING_SILENCE_MIN = 10;
export const LONG_SILENCE_HOURS = 72;

/** Машина нашего парка в том виде, в каком карте она нужна. */
export interface MapVehicle {
  id: string;
  plate_number: string;
  /** Кто за рулём сейчас; null — машина без водителя. */
  driver_name: string | null;
  /**
   * Фото закреплённого водителя (254): путь — постоянный ключ вида метки, ссылка —
   * подписанная и меняется от запроса к запросу. Нет водителя или фото — метка с номером.
   */
  driver_photo_path?: string | null;
  driver_photo_url?: string | null;
  /** Машина в архиве: точку не сшиваем, но и «проверь номер» не говорим. */
  is_archived?: boolean;
  /** Организация машины (депо): в «Hauptstandort» карта собрана из нескольких депо. */
  organization_id?: string;
}

/** Строка `vehicle_positions` в том виде, в каком её читает карта. */
export interface StoredPosition {
  /** Чья точка (депо машины; трекер без машины — компании). Нет — точка одной организации. */
  organization_id?: string;
  external_id: string;
  plate: string;
  vehicle_id: string | null;
  lat: number;
  lon: number;
  course_deg: number | null;
  speed_kmh: number | null;
  ignition: boolean | null;
  moving: boolean | null;
  fixed_at: string | null;
  /** Телеметрия листа машины (183); строки старых тестов её не несут — поля необязательны. */
  relay?: boolean | null;
  power_v?: number | null;
  fuel_percent?: number | null;
  charge_percent?: number | null;
  charging?: boolean | null;
  online?: boolean | null;
  last_update_at?: string | null;
  odometer_km?: number | null;
  blocked_by_schedule_at?: string | null;
  /** Данные шины CAN (184), jsonb как есть — проверяет `telemetryOf`. */
  can?: unknown;
}

/** Телеметрия точки для листа машины: как в базе, null = не знаем. */
export interface PointTelemetry {
  relay: boolean | null;
  powerV: number | null;
  fuelPercent: number | null;
  chargePercent: number | null;
  charging: boolean | null;
  online: boolean | null;
  lastUpdateAt: string | null;
  odometerKm: number | null;
  blockedByScheduleAt: string | null;
  /** Данные шины CAN (184); null — шина молчит. */
  can: VehicleCan | null;
}

export function telemetryOf(r: StoredPosition): PointTelemetry {
  return {
    relay: r.relay ?? null,
    powerV: r.power_v ?? null,
    fuelPercent: r.fuel_percent ?? null,
    chargePercent: r.charge_percent ?? null,
    charging: r.charging ?? null,
    online: r.online ?? null,
    lastUpdateAt: r.last_update_at ?? null,
    odometerKm: r.odometer_km ?? null,
    blockedByScheduleAt: r.blocked_by_schedule_at ?? null,
    can: parseCan(r.can),
  };
}

/**
 * Состояние точки. «Стоит» и «замолчал в поездке» — разные вопросы: машина может стоять
 * честно, а может молчать в поездке, и на карте это обязано выглядеть
 * по-разному, иначе «стоит на базе» превращается во враньё.
 */
export type MapPointState = "moving" | "parked" | "stale";

/**
 * Почему у точки нет машины. `fleet_dup` — в парке две машины с таким ключом
 * номера (карта не знает, которая); `provider_dup` — у провайдера две точки на
 * один номер, и эта не свежая; `unknown` — в парке такого номера нет;
 * `archived` — номер есть, но машина в архиве (продана, а трекер в KEPgeo
 * ещё числится): подсказка «проверь номер» тут была бы ложным следом.
 */
export type UnmatchedReason = "fleet_dup" | "provider_dup" | "unknown" | "archived";

export interface MapPoint {
  vehicleId: string | null;
  /**
   * Организация точки — депо машины. Карта «Hauptstandort» собрана из всех депо, и
   * карточка машины чужого депо открывается входом в него (`locationsOpenHref`).
   */
  orgId?: string | null;
  externalId: string;
  plate: string;
  driverName: string | null;
  /** Фото закреплённого водителя для метки; оба поля заданы вместе или оба пусты. */
  driverPhotoPath?: string | null;
  driverPhotoUrl?: string | null;
  lat: number;
  lon: number;
  courseDeg: number | null;
  speedKmh: number | null;
  state: MapPointState;
  /** Замер старше LONG_SILENCE_HOURS: серое «нет свежих данных с …», без обвинений. */
  silentLong: boolean;
  at: string | null;
  /** Возраст замера в минутах; null — времени замера нет вовсе. */
  ageMin: number | null;
  unmatched: UnmatchedReason | null;
  /** Зажигание как пришло: листу нужно «выключено» отдельно от «не знаем». */
  ignition: boolean | null;
  telemetry: PointTelemetry;
}

export interface MapData {
  points: MapPoint[];
  /** Машины парка, у которых нет точки: трекера нет, или номер сдвоен. */
  withoutPosition: { vehicle: MapVehicle; reason: "none" | "fleet_dup" }[];
  unknownCount: number;
}

/**
 * Ключ сшивки номеров. Немецкий номер печатают по-разному: «B-KEP 1011»,
 * «B KEP 1011», «bkep1011» — это одна машина. Убираем всё, кроме букв и цифр,
 * и приводим к верхнему регистру.
 *
 * Умляуты не трогаем: в номерах их не бывает, а «сообразительная» замена
 * поломала бы номер с латинской буквой, похожей на немецкую.
 */
export function plateKey(plate: string | null | undefined): string {
  return (plate ?? "").replace(/[^0-9A-Za-zÄÖÜäöü]/g, "").toUpperCase();
}

/** Более позднее из двух времён ISO; непарсящееся проигрывает. */
function laterOf(a: string | null, b: string | null): string | null {
  const ta = a ? Date.parse(a) : NaN;
  const tb = b ? Date.parse(b) : NaN;
  if (Number.isNaN(tb)) return a;
  if (Number.isNaN(ta)) return b;
  return tb > ta ? b : a;
}

/** Возраст замера в минутах на заданный «сейчас»; null — времени нет. */
export function ageMinutes(at: string | null, now: Date): number | null {
  if (!at) return null;
  const t = Date.parse(at);
  if (Number.isNaN(t)) return null;
  // Отрицательный возраст (часы устройства ушли вперёд) считаем нулём: «замер
  // из будущего» на экране хуже, чем «только что».
  return Math.max(0, Math.round((now.getTime() - t) / 60000));
}

/** Трекер обязан писать: едет или зажигание включено (стоит с мотором). */
function isActive(p: Pick<StoredPosition, "moving" | "ignition" | "speed_kmh">): boolean {
  if (p.moving === true) return true;
  // Зажигание неизвестно — о движении не судим по одной скорости: она не
  // отличает едущую машину от лежащей в кузове эвакуатора.
  return p.ignition === true;
}

export function pointState(
  p: Pick<StoredPosition, "moving" | "ignition" | "speed_kmh">,
  age: number | null,
): MapPointState {
  if (age === null) return "stale";
  if (isActive(p)) {
    // Трекер должен был написать за последние MOVING_SILENCE_MIN — и не написал.
    if (age > MOVING_SILENCE_MIN) return "stale";
    if (p.moving === true) return "moving";
    if (p.moving === undefined || p.moving === null) return (p.speed_kmh ?? 0) > 2 ? "moving" : "parked";
    return "parked"; // мотор работает, машина стоит
  }
  // Зажигание выключено: стоянка по замыслу, время замера = момент остановки.
  return "parked";
}

/**
 * Как точку показать человеку (решение владельца 28.09). Внутреннее `stale`
 * остаётся для логики, но наружу — без тревоги:
 *  - `moving` — едет;
 *  - `parked` — стоит: трекер на стоянке молчит по замыслу;
 *  - `quiet` — серое «нет свежих данных с …»: трекер замолчал при включённом
 *    зажигании или в движении, либо замер старше 72 ч. Не красное и не
 *    жёлтое — это не авария, а отсутствие новостей.
 */
export type PointLook = "moving" | "parked" | "quiet";

export function pointLook(p: Pick<MapPoint, "state"> & { silentLong?: boolean }): PointLook {
  if (p.silentLong || p.state === "stale") return "quiet";
  return p.state;
}

/**
 * Чип списка. Бывший чип «Нет связи» влит в «Стоят» (решение 28.09): молчащая
 * машина — не отдельная беда. Отдельно — только «Давно без данных» (> 72 ч),
 * чтобы умерший трекер не прятался среди стоящих навсегда. Чипы не
 * пересекаются: сумма равна «Все».
 */
export type PointChip = "moving" | "parked" | "long";

export function pointChip(p: Pick<MapPoint, "state" | "silentLong">): PointChip {
  if (p.silentLong) return "long";
  return p.state === "moving" ? "moving" : "parked";
}

/**
 * Сшивка при ЗАПИСИ: каким машинам достаются точки. Те же правила, что у
 * `buildMapData`, — иначе карта и RLS (организация строки = организация
 * машины) разошлись бы. Возвращает vehicleId для каждой точки или null.
 */
export function assignVehicles(
  positions: { externalId: string; plate: string; at: string | null }[],
  vehicles: { id: string; plate_number: string }[],
): Map<string, string | null> {
  const byKey = groupVehicles(vehicles);
  const freshest = freshestByPlate(positions);
  const out = new Map<string, string | null>();
  for (const p of positions) {
    const key = plateKey(p.plate);
    const group = key ? byKey.get(key) : undefined;
    const owns = group?.length === 1 && freshest.get(key) === p.externalId;
    out.set(p.externalId, owns ? group![0].id : null);
  }
  return out;
}

function groupVehicles<V extends { plate_number: string }>(vehicles: V[]): Map<string, V[]> {
  const byKey = new Map<string, V[]>();
  for (const v of vehicles) {
    const key = plateKey(v.plate_number);
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), v]);
  }
  return byKey;
}

/** Из нескольких точек провайдера на один номер машине достаётся самая свежая. */
function freshestByPlate(positions: { externalId: string; plate: string; at: string | null }[]): Map<string, string> {
  const best = new Map<string, { id: string; t: number }>();
  for (const p of positions) {
    const key = plateKey(p.plate);
    if (!key) continue;
    const t = p.at ? Date.parse(p.at) : Number.NEGATIVE_INFINITY;
    const cur = best.get(key);
    if (!cur || t > cur.t) best.set(key, { id: p.externalId, t: Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t });
  }
  return new Map([...best].map(([k, v]) => [k, v.id]));
}

/**
 * Сшивка при ЧТЕНИИ. Порядок точек — не случайный: сначала едущие, потом
 * стоящие, потом без связи, внутри — по номеру в парке. Список рядом с картой
 * читают сверху, и первым должно стоять то, что меняется.
 */
export function buildMapData(rows: StoredPosition[], vehicles: MapVehicle[], now: Date = new Date()): MapData {
  // Архивные машины в парк не входят: их не сшиваем и в «без трекера» не
  // считаем. Но их номера помним, чтобы назвать причину честно.
  const active = vehicles.filter((v) => !v.is_archived);
  const archivedKeys = new Set(vehicles.filter((v) => v.is_archived).map((v) => plateKey(v.plate_number)).filter(Boolean));
  const byKey = groupVehicles(active);
  const byId = new Map(active.map((v) => [v.id, v]));
  const freshest = freshestByPlate(rows.map((r) => ({ externalId: r.external_id, plate: r.plate, at: r.fixed_at })));

  const seen = new Set<string>();
  const points: MapPoint[] = [];
  for (const r of rows) {
    const key = plateKey(r.plate);
    const group = key ? byKey.get(key) : undefined;
    let v = r.vehicle_id ? byId.get(r.vehicle_id) : undefined;
    let unmatched: UnmatchedReason | null = null;
    if (!v) {
      // Причина — для человека: таблица хранит только «машины нет».
      if (group && group.length > 1) unmatched = "fleet_dup";
      else if (group && freshest.get(key) !== r.external_id) unmatched = "provider_dup";
      else if (archivedKeys.has(key)) unmatched = "archived";
      else unmatched = "unknown";
      v = undefined;
    }
    if (v) seen.add(v.id);
    const age = ageMinutes(r.fixed_at, now);
    // «Давно без данных» — по последней вести от трекера, а не по замеру:
    // у стоящей машины замер — момент остановки (крон его хранит), а жив ли
    // трекер, говорит часовая отметка в `last_update_at` (конфиг v5, 04.10).
    const heard = ageMinutes(laterOf(r.fixed_at, r.last_update_at ?? null), now);
    points.push({
      vehicleId: v?.id ?? null,
      orgId: v?.organization_id ?? r.organization_id ?? null,
      externalId: r.external_id,
      // Свой номер главнее чужого: на карте человек ищет машину в том виде, в
      // каком она записана у нас.
      plate: v?.plate_number ?? r.plate,
      driverName: v?.driver_name ?? null,
      driverPhotoPath: (v?.driver_photo_url && v.driver_photo_path) || null,
      driverPhotoUrl: (v?.driver_photo_path && v.driver_photo_url) || null,
      lat: r.lat,
      lon: r.lon,
      courseDeg: r.course_deg,
      speedKmh: r.speed_kmh,
      state: pointState(r, age),
      silentLong: heard !== null && heard > LONG_SILENCE_HOURS * 60,
      at: r.fixed_at,
      ageMin: age,
      unmatched,
      ignition: r.ignition,
      telemetry: telemetryOf(r),
    });
  }

  const rank: Record<MapPointState, number> = { moving: 0, parked: 1, stale: 2 };
  points.sort((a, b) => {
    // Точки без машины — после всех своих: человек ищет свой парк, а не чужие номера.
    if ((a.unmatched === null) !== (b.unmatched === null)) return a.unmatched === null ? -1 : 1;
    if (rank[a.state] !== rank[b.state]) return rank[a.state] - rank[b.state];
    // По цифрам госномера, как в «Автопарке» (23.10: номера парка на карте больше нет).
    return comparePlates(a.plate, b.plate);
  });

  const withoutPosition = active
    .filter((v) => !seen.has(v.id))
    .map((vehicle) => ({
      vehicle,
      reason: (byKey.get(plateKey(vehicle.plate_number))?.length ?? 0) > 1 ? ("fleet_dup" as const) : ("none" as const),
    }))
    .sort((a, b) => comparePlates(a.vehicle.plate_number, b.vehicle.plate_number));

  return { points, withoutPosition, unknownCount: points.filter((p) => p.unmatched !== null).length };
}

/**
 * Подпись маркера — всё, что меняет его вид (аудит 27.09). Минутное обновление
 * пересоздавало ВСЕ маркеры парка: на сотне машин — сотня DOM-узлов в минуту и
 * мигание. Теперь маркер с той же подписью только переезжает (`setLngLat`), а
 * пересоздаётся лишь тот, у кого сменился вид.
 */
export function markerSignature(
  p: Pick<MapPoint, "state" | "unmatched" | "plate" | "courseDeg" | "driverPhotoPath"> & { silentLong?: boolean },
  picked: boolean,
): string {
  const arrow = p.state === "moving" && p.courseDeg !== null && !p.unmatched ? Math.round(p.courseDeg) : "";
  // Фото — по пути, не по ссылке: подпись ссылки меняется, а вид метки нет.
  const photo = p.unmatched ? "" : (p.driverPhotoPath ?? "");
  return [p.unmatched ? "u" : pointLook(p), p.plate, arrow, picked ? 1 : 0, photo].join("|");
}
