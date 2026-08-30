// Общий шов телематики: три драйвера (stub / Reveal / Geotab) реализуют один
// интерфейс, остальной код (крон, экшены, UI) провайдера не различает.

// Драйверные id: stub живёт только в юнит-тестах, в БД и UI его нет
// (там «none» = телематика не подключена).
export type TelematicsProviderId = "stub" | "reveal" | "geotab";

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
}

/** Секретная часть подключения — живёт в organization_secrets одной JSON-строкой. */
export interface TelematicsCredentials {
  username?: string;
  password?: string;
  appId?: string; // Reveal: Atmosphere App ID
}

/** Несекретная часть — колонка config в telematics_connections. */
export interface TelematicsConfig {
  baseUrl?: string; // Reveal: региональный хост API
  server?: string; // Geotab: my.geotab.com или свой сервер
  database?: string; // Geotab: имя базы клиента
}
