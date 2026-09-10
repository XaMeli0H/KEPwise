// Общий шов телематики: драйверы (stub / Reveal / Geotab / KEPgeo) реализуют
// один интерфейс, остальной код (крон, экшены, UI) провайдера не различает.

// Драйверные id: stub живёт только в юнит-тестах, в БД и UI его нет
// (там «none» = телематика не подключена).
import type { TelematicsReading } from "./readings";

export type { TelematicsReading };

export type TelematicsProviderId = "stub" | "reveal" | "geotab" | "kepgeo";

/** Машина, как её видит провайдер (юнит/трекер). */
export interface TelematicsVehicle {
  externalId: string;
  name: string;
  plate: string;
}

export interface TelematicsDriver {
  /** Список юнитов аккаунта — для проверки связи и маппинга машин. */
  listVehicles(): Promise<TelematicsVehicle[]>;
  /** Текущие пробеги по внешним id, в километрах. Нет данных → нет ключа. */
  getOdometers(externalIds: string[]): Promise<Map<string, number>>;
  /**
   * Полное показание: пробег, топливо и время замера. Нужно передаче авто —
   * там в акт попадает не только пробег, но и уровень бака.
   *
   * Не всякий провайдер это умеет: Reveal и Geotab отдают только пробег, и
   * тогда в снимке будет одно поле. Драйвер, не умеющий ничего сверх пробега,
   * может не реализовывать метод — вызывающий откатится на getOdometers.
   */
  getReadings?(externalIds: string[]): Promise<Map<string, TelematicsReading>>;
}

/** Секретная часть подключения — живёт в organization_secrets одной JSON-строкой. */
export interface TelematicsCredentials {
  username?: string;
  password?: string;
  appId?: string; // Reveal: Atmosphere App ID
  /**
   * KEPgeo: служебный ключ. Не логин и пароль сотрудника: ключ выдаётся на
   * фирму, не привязан к человеку, не протухает и отзывается поодиночке.
   * Увольнение человека связь не рвёт, и чужого пароля мы не храним.
   */
  apiKey?: string;
}

/** Несекретная часть — колонка config в telematics_connections. */
export interface TelematicsConfig {
  baseUrl?: string; // Reveal и KEPgeo: адрес API
  server?: string; // Geotab: my.geotab.com или свой сервер
  database?: string; // Geotab: имя базы клиента
  /**
   * KEPgeo: брать ли пробег из показания устройства (`odometer`) вместо
   * накопленного системой (`totalDistance`). Устройство отдаёт одометр машины
   * с шины — он точнее, но приходит не со всех трекеров и в своих единицах.
   * Выясняется на живом железе, поэтому переключателем, а не догадкой.
   */
  odometerFromDevice?: boolean;
  odometerUnit?: "m" | "km";
}
