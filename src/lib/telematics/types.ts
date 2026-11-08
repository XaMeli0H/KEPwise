// Шов телематики: драйвер KEPgeo (и stub для юнит-тестов) реализует один
// интерфейс, остальной код (крон, экшены, UI) работает через него. Reveal и
// Geotab убраны 01.10 (решение владельца): телематика только своя.

// Драйверные id: stub живёт только в юнит-тестах, в БД и UI его нет
// (там «none» = телематика не подключена).
import type { VehicleCan } from "./can";
import type { TelematicsReading } from "./readings";
import type { Deadline } from "./budget";

export type { TelematicsReading };

export type TelematicsProviderId = "stub" | "kepgeo";

/**
 * Провайдеры, у которых есть что синкать. Держится ОДНИМ списком намеренно:
 * 24.09 копия в ночном обходе отстала от копии в настройках, и KEPgeo можно
 * было выбрать, но пробеги не приезжали — обход отвечал «disabled» и молчал.
 */
export const LIVE_PROVIDERS: readonly TelematicsProviderId[] = ["kepgeo"];

export function isLiveProvider(value: unknown): boolean {
  return LIVE_PROVIDERS.includes(value as TelematicsProviderId);
}

/** Машина, как её видит провайдер (юнит/трекер). */
export interface TelematicsVehicle {
  externalId: string;
  name: string;
  plate: string;
}

/**
 * Где машина сейчас. Отдельно от показания намеренно: показание отвечает на
 * «сколько проехал и сколько в баке», точка — на «где стоит». Смешав их, карта
 * тянула бы пробег и топливо на каждое обновление, а они ей не нужны.
 *
 * Нет годного фикса — нет и точки: машина в ответе просто не появляется.
 * Нулевые координаты поставили бы её в Гвинейский залив, и это выглядело бы
 * данными, а не их отсутствием.
 */
export interface TelematicsPosition {
  externalId: string;
  /** Госномер, как его печатает провайдер: по нему сшиваем со своим парком. */
  plate: string;
  lat: number;
  lon: number;
  /** Курс в градусах; у стоящей машины остаётся с последней поездки. */
  courseDeg?: number;
  speedKmh?: number;
  ignition?: boolean;
  moving?: boolean;
  /** Время ЗАМЕРА, не ответа сервера: на нём держится проверка свежести. */
  at: string | null;
  // Телеметрия для листа машины (183; умеет только KEPgeo). Нет поля — не знаем.
  /** Реле поднято — запуск заблокирован. */
  relay?: boolean;
  /** Напряжение бортсети, В. */
  powerV?: number;
  fuelPercent?: number;
  /** Заряд у электро, %. */
  chargePercent?: number;
  charging?: boolean;
  /** Трекер на связи по данным провайдера. */
  online?: boolean;
  /** Последний контакт трекера (не замер). */
  lastUpdate?: string;
  /** Пробег с CAN-шины, км. */
  odometerKm?: number;
  /** Пометка ночного графика провайдера (мета расписания, не состояние реле). */
  blockedByScheduleAt?: string;
  /** Данные шины CAN (184), уже проверенные `parseCan`; шина молчит — нет поля. */
  can?: VehicleCan;
}

/**
 * Машина провайдера, которая в связь не идёт, и почему. У KEPgeo: `no-plate`
 * (трекер без госномера — карта и пробеги её не увидят), `no-fuel-model`
 * (модель устройства без чтения топлива). Молчаливое исчезновение машины из
 * списка хуже любой ошибки: человек ищет её месяцами.
 */
export interface TelematicsProblem {
  name: string;
  reason: string;
}

export interface TelematicsDriver {
  /** Список юнитов аккаунта — для проверки связи и маппинга машин. */
  listVehicles(): Promise<TelematicsVehicle[]>;
  /** Машины, выпавшие из связи, с причинами. */
  listProblems?(): Promise<TelematicsProblem[]>;
  /**
   * Текущие пробеги по внешним id, в километрах. Нет данных → нет ключа.
   * `deadline` — бюджет ночного крона: вышло время — драйвер отдаёт то, что
   * успел, и следующую машину не начинает.
   */
  getOdometers(externalIds: string[], opts?: { deadline?: Deadline }): Promise<Map<string, number>>;
  /**
   * Полное показание: пробег, топливо и время замера. Нужно передаче авто —
   * там в акт попадает не только пробег, но и уровень бака.
   *
   * Драйвер, не умеющий ничего сверх пробега (stub), может не реализовывать
   * метод — вызывающий откатится на getOdometers.
   */
  getReadings?(externalIds: string[]): Promise<Map<string, TelematicsReading>>;
  /**
   * Точки всего парка одним запросом. У stub метода нет — и экран скажет об
   * этом словами, а не пустой картой.
   */
  getPositions?(): Promise<TelematicsPosition[]>;
}

/** Секретная часть подключения — живёт в organization_secrets одной JSON-строкой. */
export interface TelematicsCredentials {
  /**
   * KEPgeo: служебный ключ. Не логин и пароль сотрудника: ключ выдаётся на
   * фирму, не привязан к человеку, не протухает и отзывается поодиночке.
   * Увольнение человека связь не рвёт, и чужого пароля мы не храним.
   */
  apiKey?: string;
}

/** Несекретная часть — колонка config в telematics_connections. */
export interface TelematicsConfig {
  baseUrl?: string; // адрес API KEPgeo; пусто — geo-api.kepwise.de
  /**
   * KEPgeo: брать ли пробег из показания устройства (`odometer`) вместо
   * накопленного системой (`totalDistance`). Устройство отдаёт одометр машины
   * с шины — он точнее, но приходит не со всех трекеров и в своих единицах.
   * Выясняется на живом железе, поэтому переключателем, а не догадкой.
   */
  odometerFromDevice?: boolean;
  odometerUnit?: "m" | "km";
}
