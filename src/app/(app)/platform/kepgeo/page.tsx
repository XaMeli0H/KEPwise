import { requirePlatformPage } from "@/lib/auth/platform-page";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { secretConfigured } from "@/lib/platform/secrets";
import { kepgeoKeyOrgs } from "@/lib/telematics/positions-query";
import { plateKey } from "@/lib/telematics/map";
import { freePlateSuggestions } from "@/lib/telematics/kepgeo-trackers";
import {
  hostErrorParts,
  hostLastOkAt,
  kepgeoHost,
  type HostDevice,
  type HostJournalEntry,
  type HostPassport,
  type HostRoom,
  type HostUnknownDevice,
} from "@/lib/telematics/kepgeo-host";
import { KepgeoHostScreen, type HostOrgRow, type HostState } from "@/components/platform/kepgeo-host-screen";

/** Хост-журнал показываем за 30 дней (спек § 7). */
const JOURNAL_DAYS = 30;

// Хост-управление KEPgeo (спек 2026-09-26, этап H): фирмы ↔ комнаты Telematic,
// ключи, склад трекеров, журнал. Только платформенный админ на админском хосте.
//
// Данные KEPwise — служебным ключом: политика подключений — админ своей фирмы,
// и платформа под своим аккаунтом видела бы только фирмы, где сама состоит.
// Данные KEPgeo — пятью вызовами `/h1` одной волной; упавший вызов не роняет
// страницу, а даёт плашку «нет связи с KEPgeo с HH:MM» (время последнего
// удачного ответа в памяти процесса; «последний паспорт» не храним).
export default async function PlatformKepgeoPage() {
  const gate = await requirePlatformPage("/platform/kepgeo");
  if (!gate.ok) return gate.screen;
  const { locale, session } = gate;
  const admin = createAdminClient();
  const actor = { userId: session.userId, email: session.email };
  // Один снимок часов на рендер: от него и окно журнала, и «сейчас» экрана.
  const now = new Date();
  const since = new Date(now.getTime() - JOURNAL_DAYS * 86_400_000).toISOString();

  type Settled<T> = { ok: true; value: T } | { ok: false; error: string; reason: string | null };
  const settle = async <T,>(p: Promise<T>): Promise<Settled<T>> => {
    try {
      return { ok: true, value: await p };
    } catch (e) {
      return { ok: false, ...hostErrorParts(e) };
    }
  };

  // Хост: клиент без ключа кидает сразу — тогда все пять «отказов» одинаковы.
  const hostCalls = (async () => {
    let host;
    try {
      host = await kepgeoHost(actor);
    } catch (e) {
      const err = { ok: false as const, ...hostErrorParts(e) };
      return { passport: err, rooms: err, devices: err, unknown: err, journal: err };
    }
    const [passport, rooms, devices, unknown, journal] = await Promise.all([
      settle<HostPassport>(host.passport()),
      settle<HostRoom[]>(host.listRooms()),
      settle<HostDevice[]>(host.listDevices()),
      settle<HostUnknownDevice[]>(host.listUnknown()),
      settle<HostJournalEntry[]>(host.journal({ since })),
    ]);
    return { passport, rooms, devices, unknown, journal };
  })();

  const [{ data: orgRows }, { data: connRows }, keyOrgs, { data: vehicleRows }, configured, hostRes] = await Promise.all([
    admin.from("organizations").select("id, name, parent_id, kepgeo_enabled, kepgeo_room_id").order("name"),
    admin
      .from("telematics_connections")
      .select("organization_id, provider, enabled, positions_status, positions_message, positions_error_at, positions_synced_at"),
    kepgeoKeyOrgs(),
    // Машины всех фирм — постранично: кабинет читает все фирмы сразу, и при
    // тысяче машин PostgREST молча отдал бы первую тысячу (25.09).
    readAll<{ id: string; organization_id: string; plate_number: string }>((from, to) =>
      admin.from("vehicles").select("id, organization_id, plate_number").eq("is_archived", false).order("id").range(from, to),
    ),
    secretConfigured("KEPGEO_HOST_KEY"),
    hostCalls,
  ]);

  // Упавший вызов — null, не []: «не загрузилось» и «пусто» — разные экраны
  // (/qa 26.09, E1). Пустой склад при нет-связи звал бы регистрировать IMEI,
  // фирма с комнатой получала бы «комнаты ещё нет» и форму создания.
  const rooms = hostRes.rooms.ok ? hostRes.rooms.value : null;
  const devices = hostRes.devices.ok ? hostRes.devices.value : null;
  const firstFail = [hostRes.rooms, hostRes.devices, hostRes.passport, hostRes.unknown, hostRes.journal].find((r) => !r.ok);
  const host: HostState = {
    configured,
    ok: !firstFail,
    error: firstFail && !firstFail.ok ? firstFail.error : null,
    reason: firstFail && !firstFail.ok ? firstFail.reason : null,
    lastOkAt: hostLastOkAt(),
  };

  // Компании (не депо) — строки таблицы фирм; машины депо считаются к компании.
  type OrgRow = { id: string; name: string; parent_id: string | null; kepgeo_enabled: boolean; kepgeo_room_id: number | null };
  const all = (orgRows ?? []) as OrgRow[];
  const headOf = new Map(all.map((o) => [o.id, o.parent_id ?? o.id]));
  // Номера, которые уже стоят на трекерах фирмы: подсказка предлагает только
  // машины без трекера, чтобы сшивка по номеру не ломалась об опечатку. Считаем
  // по компании (комната → фирма), не по всему хосту: трекер чужой фирмы с тем
  // же номером не должен прятать машину этой (27.09).
  const companyByRoom = new Map(all.filter((o) => !o.parent_id && o.kepgeo_room_id != null).map((o) => [o.kepgeo_room_id as number, o.id]));
  const takenByCompany = new Map<string, Set<string>>();
  for (const d of devices ?? []) {
    const company = d.roomId != null ? companyByRoom.get(d.roomId) : undefined;
    const key = plateKey(d.plate);
    if (!company || !key) continue;
    takenByCompany.set(company, (takenByCompany.get(company) ?? new Set()).add(key));
  }
  const platesByCompany = new Map<string, string[]>();
  const freeByCompany = new Map<string, string[]>();
  const vehiclesByCompany = new Map<string, number>();
  for (const v of vehicleRows ?? []) {
    const head = headOf.get(v.organization_id) ?? v.organization_id;
    vehiclesByCompany.set(head, (vehiclesByCompany.get(head) ?? 0) + 1);
    if (!v.plate_number) continue;
    platesByCompany.set(head, [...(platesByCompany.get(head) ?? []), v.plate_number]);
  }
  for (const [head, plates] of platesByCompany) {
    freeByCompany.set(head, freePlateSuggestions(plates, [...(takenByCompany.get(head) ?? [])]));
  }
  const connByOrg = new Map((connRows ?? []).map((c) => [c.organization_id as string, c]));
  const orgs: HostOrgRow[] = all
    .filter((o) => !o.parent_id)
    .map((o) => {
      const c = connByOrg.get(o.id);
      return {
        id: o.id,
        name: o.name,
        enabled: Boolean(o.kepgeo_enabled),
        roomId: o.kepgeo_room_id,
        hasKey: keyOrgs.has(o.id),
        connected: Boolean(c && c.provider === "kepgeo" && c.enabled),
        provider: (c?.provider as string | undefined) ?? null,
        syncStatus: ((c?.positions_status as string | undefined) ?? "") || null,
        syncMessage: ((c?.positions_message as string | undefined) ?? "") || null,
        syncErrorAt: (c?.positions_error_at as string | null | undefined) ?? null,
        syncedAt: (c?.positions_synced_at as string | null | undefined) ?? null,
        vehicles: vehiclesByCompany.get(o.id) ?? 0,
        freePlates: freeByCompany.get(o.id) ?? [],
        fleetPlates: platesByCompany.get(o.id) ?? [],
      };
    });

  return (
    <KepgeoHostScreen
      locale={locale}
      serverNow={now.toISOString()}
      host={host}
      passport={hostRes.passport.ok ? hostRes.passport.value : null}
      orgs={orgs}
      rooms={rooms}
      devices={devices}
      unknown={hostRes.unknown.ok ? hostRes.unknown.value : null}
      journal={hostRes.journal.ok ? hostRes.journal.value : null}
    />
  );
}
