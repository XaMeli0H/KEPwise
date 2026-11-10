// scripts/showcase/layer.ts — слой «витрина» поверх основы `seedDemoCompany`.
//
// Здесь только то, чего публичному демо нельзя или незачем (решения владельца 29.09:
// без фото, без KEPgeo, посетитель отвечает за всё): лица, аккаунты людей с разными
// правами и своими областями ответственности, машины на карте. Объём «как за год» и чат
// пишут части src/lib/demo/year/ — они общие с публичным демо; сюда не дублируем.
import type { SupabaseClient } from "@supabase/supabase-js";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { resolve } from "node:path";
import { todayIn } from "../../src/lib/i18n/datetime";
import { addDaysIso } from "../../src/lib/marktzugang/dates";
import { zonedInstant } from "../../src/lib/demo/year/time";
import { MOCK_KEPGEO_URL, SHOWCASE_ZONES } from "./mock-kepgeo";
import { DEMO_OWNER_NAME } from "../../src/lib/demo/constants";
import type { DemoAssetLoader } from "../../src/lib/demo/year/context";
import { DEMO_TEAM, seedDemoTeam, type DemoTeamAccount } from "../../src/lib/demo/year/team";
import { SHOWCASE_FALLBACK_FACES, SHOWCASE_TIMEZONE } from "./cast";

export interface ShowcaseLayerOptions {
  companyId: string;
  depotId: string;
  hiddenDepotId: string;
  ownerUserId: string;
  /** id пользователя для аккаунта состава (с известным паролем): завести, если нет. */
  userIdFor: (account: DemoTeamAccount) => Promise<string>;
  asset: DemoAssetLoader;
  now: Date;
}

export interface ShowcaseLayerSummary {
  /** Свои лица (в поло KEPwise) и временные портреты. */
  ownFaces: number;
  fallbackFaces: number;
  /** У кого своего лица ещё нет. */
  withoutOwnFace: string[];
  positions: number;
}

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`showcase ${what}: ${error.message}`);
  return data;
}

// ── Карта: где машины «сейчас» ────────────────────────────────────────────────
// Карта отвечает на вопрос «где стоит машина»: в депо, в мастерской, на парковке, у водителя
// дома (места — mock-kepgeo.ts). Поэтому половина парка СТОИТ В МЕСТАХ — в списке у машины
// написано место, на карте у места число машин, — а остальные едут по району между ними.
// Точка внутри места — в пределах его радиуса: сдвиг на десятки метров от центра.
type Parked = { zone: (typeof SHOWCASE_ZONES)[number]["id"]; minutes?: number; since?: string };
/**
 * Где стоит машина (место из SHOWCASE_ZONES); остальные с водителем — едут.
 * `minutes` — стоит столько минут, `since` — с этого часа сегодня (или вчера, если час ещё не настал).
 *
 * Два сценария по времени суток — время стоянки в списке видно («seit 16:48»):
 *   • день (06–18): половина парка в рейсе, остальные стоят недавно — пауза, депо, мастерская;
 *   • вечер и ночь: смена закончена, машины в депо и у водителей дома С КОНЦА ДНЯ. Иначе
 *     кадр, снятый в одиннадцать вечера, говорит «вернулся с тура в 21:42».
 */
const PARKED_DAY: Record<string, Parked> = {
  "B-DT 2004": { zone: "z-workshop", minutes: 26 * 60 }, // в ремонте со вчера
  "B-DT 2012": { zone: "z-depot", since: "06:05" }, // свободный eSprinter на зарядке
  "B-DT 2005": { zone: "z-depot", minutes: 48 }, // вернулся с тура
  "B-DT 2009": { zone: "z-depot", minutes: 22 },
  "B-DT 2006": { zone: "z-home-demir", minutes: 95 }, // ранняя смена закончена
  "B-DT 2011": { zone: "z-parking", minutes: 17 }, // пауза
  "B-DT 2008": { zone: "z-parking", minutes: 9 },
};
const PARKED_EVENING: Record<string, Parked> = {
  "B-DT 2004": { zone: "z-workshop", minutes: 30 * 60 },
  "B-DT 2012": { zone: "z-depot", since: "06:05" },
  "B-DT 2001": { zone: "z-depot", since: "16:42" },
  "B-DT 2005": { zone: "z-depot", since: "17:08" },
  "B-DT 2007": { zone: "z-depot", since: "17:31" },
  "B-DT 2009": { zone: "z-depot", since: "16:55" },
  "B-DT 2002": { zone: "z-home-sahin", since: "17:20" },
  "B-DT 2006": { zone: "z-home-demir", since: "15:48" },
  "B-DT 2011": { zone: "z-parking", since: "17:56" },
  "B-DT 2008": { zone: "z-parking", since: "18:12" },
};
/** Маршруты тех, кто в рейсе: районы вокруг депо. */
const ROUTE_SPOTS = [
  { lat: 52.5402, lon: 13.2662, course: 95 }, // Siemensstadt
  { lat: 52.5506, lon: 13.1702, course: 300 }, // Falkenhagener Feld
  { lat: 52.5548, lon: 13.2098, course: 15 }, // Hakenfelde
  { lat: 52.5202, lon: 13.2051, course: 200 }, // Pichelsdorf
  { lat: 52.5231, lon: 13.2554, course: 110 }, // Westend
  { lat: 52.5471, lon: 13.1489, course: 270 }, // Staaken Nord
];

/**
 * Освежить «сейчас» карты: едущие машины — замер полминуты назад, связь у всех свежая.
 * Съёмка зовёт это перед кадром карты: точки основы стареют вместе с часами, и через
 * четверть часа вся карта читалась бы как «давно без данных».
 */
export async function refreshShowcasePositions(admin: SupabaseClient, orgIds: string[], now = new Date()): Promise<void> {
  const fresh = new Date(now.getTime() - 35_000).toISOString();
  await must(
    admin.from("vehicle_positions").update({ last_update_at: fresh, fetched_at: now.toISOString(), online: true }).in("organization_id", orgIds),
    "positions heartbeat",
  );
  await must(
    admin.from("vehicle_positions").update({ fixed_at: fresh }).in("organization_id", orgIds).eq("moving", true),
    "positions moving",
  );
  await must(
    admin
      .from("telematics_connections")
      .update({ positions_synced_at: now.toISOString(), positions_status: "ok", positions_message: "" })
      .in("organization_id", orgIds),
    "positions sync stamp",
  );
}

/** Временный портрет: скачать один раз в .screenshots/faces-fallback/ и привести к 400×400 webp. Нет сети — нет фото. */
async function fallbackFace(n: number): Promise<Buffer | null> {
  const dir = resolve(process.cwd(), ".screenshots/faces-fallback");
  const file = resolve(dir, `m${n}.jpg`);
  try {
    if (!existsSync(file)) {
      const res = await fetch(`https://randomuser.me/api/portraits/men/${n}.jpg`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return null;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
    return await sharp(readFileSync(file)).resize(400, 400, { fit: "cover" }).webp({ quality: 86 }).toBuffer();
  } catch {
    return null;
  }
}

export async function applyShowcaseLayer(admin: SupabaseClient, o: ShowcaseLayerOptions): Promise<ShowcaseLayerSummary> {
  const { companyId, depotId, hiddenDepotId, ownerUserId, now } = o;
  const nowIso = now.toISOString();
  const today = todayIn(SHOWCASE_TIMEZONE, now);

  // ── Аккаунты витрины состоят только в головной площадке ──
  // С доступом к нескольким площадкам над каждым разделом встаёт плашка «Dieser Bereich zeigt
  // nur Berlin-Spandau. Andere Standorte: …» — четверть кадра про то, чего на кадре нет.
  // Площадки основы остаются в базе (их люди и машины нужны её расчётам), но входа туда нет.
  await must(admin.from("organization_members").delete().in("organization_id", [depotId, hiddenDepotId]).select("id"), "depot memberships");

  // ── Подписка: действующая, без плашек пробного периода на каждом кадре ──
  await must(
    admin
      .from("subscriptions")
      .update({ status: "active", trial_ends_at: null, current_period_start: nowIso, current_period_end: `${addDaysIso(today, 330)}T00:00:00Z` })
      .in("organization_id", [companyId, depotId, hiddenDepotId]),
    "subscription",
  );

  // ── Люди с входом и лицом — те же, что у публичного демо ──
  const team = await seedDemoTeam(admin, { companyId, ownerUserId, userIdFor: o.userIdFor, asset: o.asset, now });

  // ── Области ответственности — по людям, а не все на одном «посетителе» ──
  // В публичном демо за всё отвечает посетитель (напоминания приходят ему); здесь экран
  // «Ответственные» обязан показывать то, что обещает лендинг: у каждой области свой человек.
  const members = (await must(
    admin.from("organization_members").select("id, user_id").eq("organization_id", companyId).limit(100),
    "members",
  )) as { id: string; user_id: string }[];
  const userByName = new Map<string, string>([[DEMO_OWNER_NAME, ownerUserId]]);
  for (const acc of DEMO_TEAM) userByName.set(acc.name, await o.userIdFor(acc));
  const memberOf = (name: string) => {
    const m = members.find((x) => x.user_id === userByName.get(name));
    if (!m) throw new Error(`showcase: «${name}» не состоит в компании`);
    return m.id;
  };
  const RESPONSIBLE: Record<string, string> = {
    fleet: "Stefan Richter",
    inspection: "Stefan Richter",
    maintenance: "Stefan Richter",
    inventory: "Stefan Richter",
    scheduling: "Katharina Beck",
    claims: "Katharina Beck",
    incidents: "Katharina Beck",
    hr: "Olena Kravets",
    fuel: "Olena Kravets",
    insurance: "Olena Kravets",
    compliance: "Olena Kravets",
    marktzugang: DEMO_OWNER_NAME,
  };
  await must(admin.from("org_responsibilities").delete().eq("organization_id", companyId).select("id"), "responsibilities clear");
  await must(
    admin
      .from("org_responsibilities")
      .insert(Object.entries(RESPONSIBLE).map(([category, name]) => ({ organization_id: companyId, category, member_id: memberOf(name) }))),
    "responsibilities",
  );

  // ── Временные портреты тем, у кого своего лица ещё нет (SHOWCASE_FALLBACK_FACES=0 — выключить) ──
  let fallbackFaces = 0;
  if (process.env.SHOWCASE_FALLBACK_FACES !== "0" && team.withoutPhoto.length) {
    const staff = (await must(
      admin.from("employees").select("id, organization_id, full_name").eq("organization_id", companyId).is("photo_path", null).limit(500),
      "staff without photo",
    )) as { id: string; organization_id: string; full_name: string }[];
    for (const e of staff) {
      const n = SHOWCASE_FALLBACK_FACES[e.full_name];
      const image = n === undefined ? null : await fallbackFace(n);
      if (!image) continue;
      const path = `${e.organization_id}/employees/${e.id}/photo-seed.webp`;
      const up = await admin.storage.from("documents").upload(path, image, { contentType: "image/webp", upsert: true });
      if (up.error) throw new Error(`showcase photo ${e.full_name}: ${up.error.message}`);
      await must(admin.from("employees").update({ photo_path: path }).eq("id", e.id), `photo path ${e.full_name}`);
      fallbackFaces++;
    }
  }

  // ── KEPgeo: раздел включён, подключение есть, машины на карте ──
  await must(admin.from("organizations").update({ kepgeo_enabled: true }).eq("id", companyId), "kepgeo flag");
  await must(
    admin.from("telematics_connections").insert({
      organization_id: companyId,
      provider: "kepgeo",
      enabled: true,
      // Адрес подставного провайдера съёмки (mock-kepgeo.ts): у него карта берёт места.
      // Вне съёмки он не запущен — карта остаётся с машинами, но без мест.
      config: { baseUrl: MOCK_KEPGEO_URL },
      last_sync_at: new Date(now.getTime() - 2 * 3_600_000).toISOString(),
      last_sync_status: "ok",
      positions_synced_at: nowIso,
      positions_status: "ok",
    }),
    "telematics connection",
  );
  // Ключ — заглушка: боевых ключей в сиде нет и быть не должно.
  await must(
    admin.from("organization_secrets").insert({
      organization_id: companyId,
      name: "TELEMATICS_CREDENTIALS",
      value: JSON.stringify({ apiKey: "showcase-only" }),
      updated_by: ownerUserId,
    }),
    "telematics secret",
  );
  // Вид мест («депо», «мастерская», «дом») хранит KEPwise, сами места — провайдер.
  await must(
    admin.from("kepgeo_zone_kinds").insert(SHOWCASE_ZONES.map((z) => ({ organization_id: companyId, zone_id: z.id, kind: z.kind }))),
    "zone kinds",
  );
  const fleet = (await must(
    admin
      .from("vehicles")
      .select("id, organization_id, plate_number, status, fuel_type, current_odometer, assigned_employee_id")
      .in("organization_id", [companyId, depotId])
      .eq("is_archived", false)
      .order("plate_number")
      .limit(200),
    "fleet",
  )) as { id: string; organization_id: string; plate_number: string; status: string; fuel_type: string | null; current_odometer: number | null; assigned_employee_id: string | null }[];
  const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000).toISOString();
  const zoneById = new Map(SHOWCASE_ZONES.map((z) => [z.id as string, z]));
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: SHOWCASE_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(now));
  const PARKED_AT = hour >= 6 && hour < 18 ? PARKED_DAY : PARKED_EVENING;
  /** Момент остановки: «столько минут назад» или «с этого часа» — сегодня, а если час ещё не настал, вчера. */
  const stoppedAt = (p: Parked | undefined): string => {
    if (p?.since) {
      const at = zonedInstant(today, p.since, SHOWCASE_TIMEZONE);
      return Date.parse(at) < now.getTime() - 5 * 60_000 ? at : zonedInstant(addDaysIso(today, -1), p.since, SHOWCASE_TIMEZONE);
    }
    return minutesAgo(p?.minutes ?? 30);
  };
  let route = 0;
  const parkedInZone = new Map<string, number>();
  const positionRows = fleet
    .filter((v) => v.organization_id === companyId)
    .map((v, i) => {
      const parked = PARKED_AT[v.plate_number];
      const zone = parked ? zoneById.get(parked.zone) : undefined;
      const electric = v.fuel_type === "electric";
      let place: { lat: number; lon: number; course: number | null };
      if (zone) {
        // Машины одного места не стоят в одной точке: шаг ~25 м, внутри радиуса.
        const n = parkedInZone.get(zone.id) ?? 0;
        parkedInZone.set(zone.id, n + 1);
        place = { lat: zone.lat + (n - 1) * 0.00022, lon: zone.lon + ((n % 2) - 0.5) * 0.0005, course: null };
      } else {
        const spot = ROUTE_SPOTS[route++ % ROUTE_SPOTS.length];
        place = { lat: spot.lat, lon: spot.lon, course: spot.course };
      }
      const moving = !zone;
      return {
        organization_id: v.organization_id,
        external_id: `veh_${i + 1}`,
        plate: v.plate_number,
        vehicle_id: v.id,
        lat: place.lat,
        lon: place.lon,
        course_deg: place.course,
        speed_kmh: moving ? 24 + ((i * 7) % 23) : 0,
        ignition: moving,
        moving,
        // Замер: у едущей — только что, у стоящей — момент остановки.
        fixed_at: moving ? minutesAgo(0.6) : stoppedAt(parked),
        last_update_at: minutesAgo(0.6),
        fetched_at: nowIso,
        online: true,
        power_v: moving ? 14.1 : 12.6,
        fuel_percent: electric ? null : 38 + ((i * 11) % 52),
        charge_percent: electric ? 54 + ((i * 9) % 38) : null,
        charging: electric ? !moving : null,
        odometer_km: v.current_odometer,
      };
    });
  if (positionRows.length) await must(admin.from("vehicle_positions").insert(positionRows), "positions");

  // ── Колокольчик: служебные уведомления от триггеров слоя прочитаны ──
  await must(
    admin.from("notifications").update({ is_read: true }).in("organization_id", [companyId, depotId, hiddenDepotId]).eq("is_read", false),
    "notifications read",
  );

  return { ownFaces: team.photos, fallbackFaces, withoutOwnFace: team.withoutPhoto, positions: positionRows.length };
}

/**
 * День рождения «сегодня» — только по флагу и отдельным проходом съёмки. Праздничная плашка
 * именинника висит поверх КАЖДОГО экрана и съедает четверть кадра, поэтому в обычной сборке
 * ни у кого день рождения на сегодня не выпадает. Для кадра «день рождения»:
 * SHOWCASE_BIRTHDAY_TODAY=1 npm run seed:showcase → SCREENSHOTS_ONLY=birthday → обычный
 * npm run seed:showcase. Зовётся ПОСЛЕ частей «год работы»: часть «people» сама ставит
 * дни рождения (двое «на этой неделе») и перезаписала бы дату.
 */
export async function birthdayToday(admin: SupabaseClient, companyId: string, now: Date): Promise<void> {
  const today = todayIn(SHOWCASE_TIMEZONE, now);
  await must(
    admin.from("employees").update({ birth_date: `1994-${today.slice(5)}` }).eq("organization_id", companyId).eq("employee_code", "F-02"),
    "birthday today",
  );
}
