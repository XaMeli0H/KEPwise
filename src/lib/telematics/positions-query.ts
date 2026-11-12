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
import { isCompanyEmployeePath } from "@/lib/personnel/employee-paths";
import { companyOrgIdsOf, employeePhotoHrefs } from "@/lib/personnel/sick-notes-server";
import { denyReasonFromMessage, type KepgeoDenyReason } from "./kepgeo";
import { getOrgSecret } from "@/lib/platform/secrets";
import { hasKepgeoKey } from "./kepgeo-key";
import { compositionSig } from "./kepgeo-live";
import { buildMapData, type MapData, type MapPoint, type MapVehicle, type StoredPosition } from "./map";

export interface KepgeoStatus {
  /** Подключение есть, провайдер KEPgeo и включено. */
  connected: boolean;
  /**
   * В секрете подключения лежит ключ KEPgeo. «Подключено» (строка включена) не
   * значит «ключ есть»: без него любой вызов провайдера кидает «kein Schlüssel»
   * и клиент получает 500 — экран такие вызовы не шлёт (follow-up 42).
   */
  hasKey: boolean;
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
  // Ключ читаем в одной волне со строкой подключения (секрет кэшируется на минуту).
  const [{ data }, secret] = await Promise.all([
    createAdminClient()
      .from("telematics_connections")
      .select("provider, enabled, positions_synced_at, positions_error_at, positions_status, positions_message")
      .eq("organization_id", connOrgId)
      .maybeSingle(),
    // readOrgDbSecret сам глотает сбой чтения (тогда «ключа нет»), отдельный catch не нужен.
    getOrgSecret(connOrgId, "TELEMATICS_CREDENTIALS"),
  ]);
  const connected = Boolean(data && data.provider === "kepgeo" && data.enabled);
  return {
    connected,
    hasKey: hasKepgeoKey(secret),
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
export const kepgeoEnabledFor = cache(async (connOrgId: string): Promise<boolean> => (await kepgeoFlagRead(connOrgId)) === true);

/**
 * Флаг платформы с различением сбоя базы: `"error"` — прочитать не удалось.
 * Живому опросу это важно: «выключено» (403) освобождает карту и уводит со
 * страницы, а сбой базы — лишь пропущенный опрос (503), карта остаётся.
 * Страницы и гарды берут `kepgeoEnabledFor` (сбой там — «нет», как раньше).
 */
export const kepgeoFlagRead = cache(async (connOrgId: string): Promise<boolean | "error"> => {
  const { data, error } = await createAdminClient().from("organizations").select("kepgeo_enabled").eq("id", connOrgId).maybeSingle();
  if (error) {
    console.error("[kepgeo] platform flag read failed:", error.message);
    return "error";
  }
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

/** Карта страницы: данные, отпечаток состава и срок подписанных ссылок фото. */
export interface KepgeoMap extends MapData {
  /** Отпечаток состава (`compositionSig`): сменился — опросу мало, нужен рендер страницы. */
  compositionSig: string;
  /** Когда истекает самая ранняя ссылка фото, мс эпохи; null — фото нет. */
  photosExpireAt: number | null;
}

/** Точки и парк организации под правами человека — одной волной. */
async function readMapRows(orgIds: readonly string[]): Promise<{ rows: StoredPosition[]; fleet: FleetRow[] }> {
  const supabase = await createClient();
  // Строк — по одной на машину провайдера (крон держит последнюю точку), то есть
  // не больше парка: таблица не растёт со временем, `readAll` не нужен.
  // Организаций обычно одна (активная); в «Hauptstandort» — все депо, где у
  // человека есть право «KEPgeo» (29.10, владелец: «общее KEPgeo в основной»).
  // Права решает RLS (179/180) и сама RPC парка: id приходят из сессии, не из запроса.
  const [{ data: rows }, ...fleets] = await Promise.all([
    supabase
      .from("vehicle_positions")
      .select(
        "organization_id, external_id, plate, vehicle_id, lat, lon, course_deg, speed_kmh, ignition, moving, fixed_at, relay, power_v, fuel_percent, charge_percent, charging, online, last_update_at, odometer_km, blocked_by_schedule_at, can",
      )
      .in("organization_id", [...orgIds])
      .order("external_id"),
    ...orgIds.map((id) => supabase.rpc("kepgeo_fleet", { p_org: id })),
  ]);
  const fleet = fleets.flatMap((f, i) => ((f.data ?? []) as FleetRow[]).map((v) => ({ ...v, organization_id: orgIds[i] })));
  return { rows: (rows ?? []) as StoredPosition[], fleet };
}

/** Строка парка для сшивки; `photoUrl` — ссылка на фото или null. */
function mapVehicle(v: FleetRow, photoUrl: string | null): MapVehicle {
  return {
    id: v.id,
    plate_number: v.plate_number,
    driver_name: v.driver_name,
    driver_photo_path: v.driver_photo_path ?? null,
    driver_photo_url: photoUrl,
    is_archived: Boolean(v.is_archived),
    ...(v.organization_id ? { organization_id: v.organization_id } : {}),
  };
}

/**
 * Точки и парк активной организации — под правами человека.
 *
 * Организация нужна целиком (с `parent_id`): фото водителя, переехавшего между
 * локациями, лежит под папкой старой, и без компании путь молча не пройдёт сверку.
 */
export async function readKepgeoMap(
  org: { id: string; parent_id?: string | null },
  now = new Date(),
  orgIds: readonly string[] = [org.id],
): Promise<KepgeoMap> {
  // Локации компании (сверка папки фото) — в той же волне, что точки и парк
  // (React cache): подпись фото после волны берёт готовый ответ, без ступени.
  const [{ rows, fleet }] = await Promise.all([readMapRows(orgIds), companyOrgIdsOf(org)]);
  // Фото закреплённых водителей (254) — постоянные адреса (25.10): не протухают, и
  // браузер держит их в кэше, так что метки не перекачивают фото при обновлении.
  // Без фото в парке функция выходит сразу, без запросов; до миграции в облаке
  // колонок нет — `?? null`, и метки остаются с номером.
  const photoUrls = await employeePhotoHrefs(
    org,
    fleet.flatMap((v) => (v.driver_id && v.driver_photo_path ? [{ id: v.driver_id, photo_path: v.driver_photo_path }] : [])),
  );
  const vehicles = fleet.map((v) => mapVehicle(v, (v.driver_photo_path && photoUrls.get(v.driver_photo_path)) || null));
  const data = buildMapData(rows, vehicles, now);
  return {
    ...data,
    compositionSig: compositionSig(data.points, vehicles),
    // Адреса фото не истекают: полный рендер нужен только при смене состава.
    photosExpireAt: null,
  };
}

/**
 * То же для живого опроса (§ 5.5): позиции и отпечаток состава, БЕЗ подписи фото.
 * У точки остаётся путь фото — ссылку экран берёт из последнего рендера страницы
 * (`withRenderedPhotos`); подписывать раз в 30 с — лишняя работа и лишний вес.
 */
export async function readKepgeoLive(
  org: { id: string; parent_id?: string | null },
  now = new Date(),
  scopeIds: readonly string[] = [org.id],
): Promise<{ points: MapPoint[]; compositionSig: string }> {
  const [{ rows, fleet }, orgIds] = await Promise.all([readMapRows(scopeIds), companyOrgIdsOf(org)]);
  // Путь вместо ссылки — только чтобы сшивка оставила путь у точки (она держит
  // путь и ссылку парой); сама ссылка из ответа убирается ниже. Путь — лишь тот,
  // что прошёл бы сверку папки при подписи на странице (фото именно этого
  // водителя под локациями компании); иначе точка без фото, как на странице.
  const vehicles = fleet.map((v) =>
    mapVehicle(
      v,
      v.driver_id && v.driver_photo_path && isCompanyEmployeePath(v.driver_photo_path, orgIds, v.driver_id, "employees") ? v.driver_photo_path : null,
    ),
  );
  const { points } = buildMapData(rows, vehicles, now);
  return {
    points: points.map((p) => (p.driverPhotoUrl ? { ...p, driverPhotoUrl: null } : p)),
    // Отпечаток — по пути из парка (`driver_photo_path`), как у страницы: сверка папки его не меняет.
    compositionSig: compositionSig(points, vehicles),
  };
}
