// Чтение для экрана карты KEPgeo. Три источника, три разных клиента — и это
// намеренно (спек, решения 1 и «после сторожа»):
//
//  - точки — обычный клиент под RLS (право «KEPgeo»);
//  - парк с водителями — функция `kepgeo_fleet` (проверяет право сама): право
//    на карту не открывает vehicles/employees, а employees открывать целиком
//    нельзя — там Steuer-ID и IBAN; из сотрудника берём только имя и фото (254);
//  - статус подключения — сервисный ключ после гарда, узкий набор полей:
//    политика подключения — «Телематика: изменять», и держатель одной карты
//    иначе видел бы «не подключено» при работающей связи (урок 15.09).
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { employeePhotoSignedUrls } from "@/lib/personnel/sick-notes-server";
import { denyReasonFromMessage, type KepgeoDenyReason } from "./kepgeo";
import { hasKepgeoKey } from "./kepgeo-key";
import { buildMapData, type MapData, type MapVehicle, type StoredPosition } from "./map";

export interface KepgeoStatus {
  /** Подключение есть, провайдер KEPgeo и включено. */
  connected: boolean;
  syncedAt: string | null;
  errorAt: string | null;
  status: "" | "ok" | "error";
  /** Сообщение провайдера — только держателю «Телематика: изменять». */
  message: string | null;
  /**
   * Почему провайдер отказал — всем, не только держателю «Телематики»: «доступ
   * отключён провайдером» и «срок истёк» человек должен видеть словами, а не
   * как «не удалось обновить» (спек 26.09, § 8). Восстанавливается из маркера
   * в тексте статуса; null — отказа нет или причина не из этого списка.
   */
  denied: KepgeoDenyReason | null;
  /** Часы сервера в момент чтения: свежесть считаем от них, а не от часов телефона. */
  serverNow: string;
}

export interface KepgeoScreenData {
  status: KepgeoStatus;
  map: MapData;
}

/** Статус подключения компании — узко, сервисным ключом; зовётся после гарда. */
export async function readKepgeoStatus(connOrgId: string, withMessage: boolean): Promise<KepgeoStatus> {
  const { data } = await createAdminClient()
    .from("telematics_connections")
    .select("provider, enabled, positions_synced_at, positions_error_at, positions_status, positions_message")
    .eq("organization_id", connOrgId)
    .maybeSingle();
  const connected = Boolean(data && data.provider === "kepgeo" && data.enabled);
  return {
    connected,
    syncedAt: (data?.positions_synced_at as string | null) ?? null,
    errorAt: (data?.positions_error_at as string | null) ?? null,
    status: ((data?.positions_status as string) ?? "") as KepgeoStatus["status"],
    message: withMessage ? ((data?.positions_message as string) || null) : null,
    denied: data?.positions_status === "error" ? denyReasonFromMessage(data?.positions_message as string) : null,
    serverNow: new Date().toISOString(),
  };
}

/**
 * Есть ли у компании KEPgeo — для вкладки, страницы, настроек, прав и крона.
 *
 * Только флаг платформы (180): у кого нет нашей телематики — нет и KEPgeo
 * (решение владельца 25.09). Состояние подключения — отдельный вопрос экрана:
 * фирма с флагом, чей админ погасил подключение, видит вкладку и карточку
 * «KEPgeo не подключён — включи в настройках», а не теряет раздел молча
 * (прогон 25.09: ветка объяснения была недостижима). `cache` — оболочка и
 * страница спрашивают это в одном запросе, второй раз в базу не ходим.
 */
export const kepgeoEnabledFor = cache(async (connOrgId: string): Promise<boolean> => {
  const { data } = await createAdminClient().from("organizations").select("kepgeo_enabled").eq("id", connOrgId).maybeSingle();
  return Boolean(data?.kepgeo_enabled);
});

/** То же, под именем, которым пользуются настройки и права. */
export const kepgeoFlagFor = kepgeoEnabledFor;

/** Фирмы, у которых в секрете телематики лежит именно ключ KEPgeo — для кабинета. */
export async function kepgeoKeyOrgs(): Promise<Set<string>> {
  const { data } = await createAdminClient()
    .from("organization_secrets")
    .select("organization_id, value")
    .eq("name", "TELEMATICS_CREDENTIALS");
  return new Set((data ?? []).filter((r) => hasKepgeoKey(r.value as string)).map((r) => r.organization_id as string));
}

/** Строка `kepgeo_fleet`: `driver_id` нужен только серверу — сверить папку фото. */
type FleetRow = MapVehicle & { driver_id?: string | null };

/**
 * Точки и парк активной организации — под правами человека.
 *
 * Организация нужна целиком (с `parent_id`): фото водителя, переехавшего между
 * локациями, лежит под папкой старой, и без компании путь молча не пройдёт сверку.
 */
export async function readKepgeoMap(org: { id: string; parent_id?: string | null }, now = new Date()): Promise<MapData> {
  const orgId = org.id;
  const supabase = await createClient();
  const [{ data: rows }, { data: fleetData }] = await Promise.all([
    supabase
      .from("vehicle_positions")
      .select(
        "external_id, plate, vehicle_id, lat, lon, course_deg, speed_kmh, ignition, moving, fixed_at, relay, power_v, fuel_percent, charge_percent, charging, online, last_update_at, odometer_km, blocked_by_schedule_at, can",
      )
      .eq("organization_id", orgId)
      .order("external_id"),
    supabase.rpc("kepgeo_fleet", { p_org: orgId }),
  ]);
  const fleet = (fleetData ?? []) as FleetRow[];
  // Фото закреплённых водителей (254). Без фото в парке функция выходит сразу, без запросов;
  // до миграции в облаке колонок нет — `?? null`, и метки остаются с номером.
  const photoUrls = await employeePhotoSignedUrls(
    org,
    fleet.flatMap((v) => (v.driver_id && v.driver_photo_path ? [{ id: v.driver_id, photo_path: v.driver_photo_path }] : [])),
  );
  return buildMapData((rows ?? []) as StoredPosition[], fleet.map((v) => ({
    id: v.id,
    plate_number: v.plate_number,
    fleet_number: v.fleet_number,
    driver_name: v.driver_name,
    driver_photo_path: v.driver_photo_path ?? null,
    driver_photo_url: (v.driver_photo_path && photoUrls.get(v.driver_photo_path)) || null,
    is_archived: Boolean(v.is_archived),
  })), now);
}
