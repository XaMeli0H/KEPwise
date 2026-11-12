// Чтение подписанных актов передачи машин за период — для экрана «История передач машин»
// (/fleet/handovers, 03.11). Сборка строк и итог — чистый handover-journal.ts; здесь
// только база. Читаем как человек (RLS): право то же, что у списка парка — «Автопарк»
// хотя бы на просмотр, и акты чужих локаций политика не отдаст.
import "server-only";

import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { dateIn } from "@/lib/i18n/datetime";
import { addDays } from "@/lib/fuel-audit/period";
import { periodDrivers, type DriverAssignment } from "@/lib/fuel-audit/vehicle-drivers";
import { authorNamesChecked } from "@/lib/auth/authors";
import { loadActOdometerState, type ActOdometerFix } from "@/lib/fleet/act-odometer";
import { collectVehicleHandoverEvents, type JournalHandoverRow, type VehicleHandoverEvent } from "./handover-journal";
import type { HolderAtStart, IdleVehicle } from "./handover-export";

/** Снимки — кусками по 100 id: `.in()` по тысяче актов не влезает в URL (как в history.ts). */
const HANDOVER_IDS_PER_REQUEST = 100;

export type VehicleHandoverJournal = {
  events: VehicleHandoverEvent[];
  /** Госномер машины по id (включая архивные). */
  vehicles: Map<string, string>;
  employees: Map<string, string>;
  authors: Map<string, string>;
  /** Исправленный пробег акта (221): верное число и причина. */
  odometerFixes: Map<string, ActOdometerFix>;
  /** Акты, у которых сохранён снимок отчёта — только на них ссылка ведёт в документ. */
  reported: Set<string>;
  /** Машины журнала, ушедшие в архив (для файла: пометка у госномера). */
  archived: Set<string>;
  /** Держатель машины в день перед началом периода — только при `withStart` (для файла). */
  starts: Map<string, HolderAtStart>;
  /** Машины локации без передач в периоде (только при `withStart`), водитель — за весь период. */
  idle: IdleVehicle[];
  /**
   * Что-то нужное ФАЙЛУ не прочиталось (госномера, имена, исправления пробега, имена
   * держателей): экран с «—» обходится, а файл, выглядящий полным, хуже отказа.
   */
  incomplete: boolean;
};

export async function loadVehicleHandoverJournal(p: {
  orgId: string;
  /** Локации компании с правом читателя: имена сотрудников после переезда живут там. */
  orgIds: string[];
  period: { from: string; to: string };
  tz: string | null | undefined;
  /** Для файла (12.11): ещё и «у кого машина была на начало периода». Экран не просит. */
  withStart?: boolean;
}): Promise<VehicleHandoverJournal | null> {
  const { orgId, orgIds, period, tz } = p;
  const supabase = await createClient();
  // Момент подписания — timestamptz, а период — дни в поясе компании: берём с запасом в
  // сутки по краям и отсекаем точно по `dateIn` (как у переносов карт).
  const rows = await readAll<JournalHandoverRow>((from, to) =>
    supabase
      .from("vehicle_handovers")
      .select("id, vehicle_id, from_employee_id, to_employee_id, odometer_km, reason, reason_note, note, submitted_at, created_at, created_by")
      .eq("organization_id", orgId)
      .eq("status", "submitted")
      .gte("submitted_at", `${addDays(period.from, -1)}T00:00:00Z`)
      .lt("submitted_at", `${addDays(period.to, 2)}T00:00:00Z`)
      .order("submitted_at")
      .order("id")
      .range(from, to),
  );
  // Обрыв журнала — не «пустой период»: список, выглядящий целым, хуже отказа.
  if (rows.error) {
    console.error("[fleet] handover journal:", rows.error.message);
    return null;
  }
  const events = collectVehicleHandoverEvents(rows.data, (iso) => dateIn(iso, tz)).filter(
    (e) => e.day >= period.from && e.day <= period.to,
  );
  const ids = events.map((e) => e.id);
  const vehicleIds = [...new Set(events.map((e) => e.vehicleId))];
  const employeeIds = [...new Set(events.map((e) => e.employeeId).filter((id): id is string => Boolean(id)))];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += HANDOVER_IDS_PER_REQUEST) chunks.push(ids.slice(i, i + HANDOVER_IDS_PER_REQUEST));

  const [vehicles, employees, authors, odo, hashPages, assignments] = await Promise.all([
    vehicleIds.length
      ? readByIds<{ id: string; plate_number: string; is_archived: boolean }>(vehicleIds, (part, from, to) =>
          supabase.from("vehicles").select("id, plate_number, is_archived").in("organization_id", orgIds).in("id", part).order("id").range(from, to),
        )
      : Promise.resolve({ data: [] as { id: string; plate_number: string; is_archived: boolean }[], error: null }),
    employeeIds.length
      ? readByIds<{ id: string; full_name: string }>(employeeIds, (part, from, to) =>
          supabase.from("employees").select("id, full_name").in("organization_id", orgIds).in("id", part).order("id").range(from, to),
        )
      : Promise.resolve({ data: [] as { id: string; full_name: string }[], error: null }),
    authorNamesChecked(supabase, events.map((e) => e.recordedBy)),
    loadActOdometerState(supabase, orgId, ids),
    Promise.all(
      chunks.map((chunk) =>
        readAll<{ handover_id: string }>((from, to) =>
          supabase.from("vehicle_handover_report_hashes").select("handover_id").eq("organization_id", orgId).in("handover_id", chunk).order("handover_id").range(from, to),
        ),
      ),
    ),
    p.withStart ? readHolderAssignments(supabase, orgIds, vehicleIds, addDays(period.from, -1)) : Promise.resolve(null),
  ]);
  for (const e of [vehicles.error, employees.error]) if (e) console.error("[fleet] handover journal names:", e.message);
  let incomplete = Boolean(vehicles.error || employees.error || odo.failed || authors.failed);

  // Держатель на начало периода — тем же расчётом, что водитель периода в аудите топлива
  // (`periodDrivers`), на один день: «день перед началом». Закрепления не прочитались —
  // у всех машин «нет данных», а не «в депо».
  const starts = new Map<string, HolderAtStart>();
  const names = new Map(employees.data.map((e) => [e.id, e.full_name]));
  if (assignments) {
    if (assignments.error) {
      for (const id of vehicleIds) starts.set(id, { kind: "unknown" });
    } else {
      const dayBefore = addDays(period.from, -1);
      const holders = periodDrivers(assignments.data, vehicleIds, { from: dayBefore, to: dayBefore }, tz || "Europe/Berlin");
      for (const id of vehicleIds) {
        const holder = holders.get(id);
        starts.set(id, holder ? { kind: "driver", employeeId: holder } : { kind: "depot" });
      }
      // Держатель мог не встретиться ни в одной передаче периода — имя читаем отдельно.
      const missing = [...new Set([...holders.values()].filter((id): id is string => Boolean(id) && !names.has(id!)))];
      if (missing.length) {
        const extra = await readByIds<{ id: string; full_name: string }>(missing, (part, from, to) =>
          supabase.from("employees").select("id, full_name").in("organization_id", orgIds).in("id", part).order("id").range(from, to),
        );
        if (extra.error) {
          console.error("[fleet] handover journal holders:", extra.error.message);
          incomplete = true;
        }
        for (const e of extra.data) names.set(e.id, e.full_name);
      }
    }
  }
  // Машины без передач в периоде (решение владельца 12.11): локация, заведены не позже конца
  // периода, не архивные — а архивные лишь с закреплением в периоде. Водитель — тем же
  // `periodDrivers` по ВСЕМУ периоду, что и в аудите топлива. Только путь файла.
  const idle: IdleVehicle[] = [];
  if (p.withStart) {
    const withEvents = new Set(vehicleIds);
    const fleet = await readAll<{ id: string; plate_number: string; is_archived: boolean; created_at: string }>((from, to) =>
      supabase
        .from("vehicles")
        .select("id, plate_number, is_archived, created_at")
        .eq("organization_id", orgId)
        // Грубая граница в базе с запасом в сутки; точный день — в поясе компании ниже.
        .lt("created_at", `${addDays(period.to, 2)}T00:00:00Z`)
        .order("id")
        .range(from, to),
    );
    if (fleet.error) {
      console.error("[fleet] handover journal idle vehicles:", fleet.error.message);
      incomplete = true;
    } else {
      const candidates = fleet.data.filter((v) => !withEvents.has(v.id) && dateIn(v.created_at, tz) <= period.to);
      const ids = candidates.map((v) => v.id);
      const periodAssignments = ids.length ? await readHolderAssignments(supabase, orgIds, ids, period.from) : { data: [], error: null };
      if (periodAssignments.error) {
        incomplete = true;
      } else {
        const drivers = periodDrivers(periodAssignments.data, ids, period, tz || "Europe/Berlin");
        const missing = [...new Set([...drivers.values()].filter((id): id is string => Boolean(id) && !names.has(id!)))];
        if (missing.length) {
          const extra = await readByIds<{ id: string; full_name: string }>(missing, (part, from, to) =>
            supabase.from("employees").select("id, full_name").in("organization_id", orgIds).in("id", part).order("id").range(from, to),
          );
          if (extra.error) {
            console.error("[fleet] handover journal idle drivers:", extra.error.message);
            incomplete = true;
          }
          for (const e of extra.data) names.set(e.id, e.full_name);
        }
        for (const v of candidates) {
          const driver = drivers.get(v.id) ?? null;
          // Архивная машина — только если за ней в периоде было закрепление.
          if (v.is_archived && !driver) continue;
          idle.push({ vehicleId: v.id, plate: v.plate_number, archived: v.is_archived, employeeId: driver });
        }
      }
    }
  }
  const reported = new Set<string>();
  for (const page of hashPages) {
    if (page.error) console.error("[fleet] handover journal reports:", page.error.message);
    for (const r of page.data) reported.add(r.handover_id);
  }

  return {
    events,
    // Машина — госномером: внутренний номер парка в передачах не показываем (23.10).
    vehicles: new Map(vehicles.data.map((v) => [v.id, v.plate_number])),
    employees: names,
    authors: authors.names,
    odometerFixes: odo.fixes,
    reported,
    archived: new Set(vehicles.data.filter((v) => v.is_archived).map((v) => v.id)),
    starts,
    idle,
    incomplete,
  };
}

/**
 * Чтение по списку id кусками по HANDOVER_IDS_PER_REQUEST: сотни uuid в одном `.in()` не
 * влезают в адрес (шлюз режет), и чтение падает. Каждый кусок — постранично; упал любой —
 * ошибка (вызывающий решает: экран терпит, файл отказывает).
 */
async function readByIds<T>(
  ids: string[],
  build: (part: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  let error: { message: string } | null = null;
  for (let i = 0; i < ids.length; i += HANDOVER_IDS_PER_REQUEST) {
    const part = ids.slice(i, i + HANDOVER_IDS_PER_REQUEST);
    const page = await readAll<T>((from, to) => build(part, from, to));
    out.push(...page.data);
    error = error ?? page.error;
  }
  return { data: out, error };
}

/**
 * Закрепления машин для «держателя на начало периода». Читаем, как аудит топлива
 * (vehicle-drivers-server.ts): постранично, по организации, кусками по id машин; кончившиеся
 * раньше дня до начала на ответ не влияют (запас в сутки — граница закрепления это момент UTC).
 */
async function readHolderAssignments(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgIds: string[],
  vehicleIds: string[],
  dayBefore: string,
): Promise<{ data: DriverAssignment[]; error: { message: string } | null }> {
  const out: DriverAssignment[] = [];
  for (let i = 0; i < vehicleIds.length; i += HANDOVER_IDS_PER_REQUEST) {
    const part = vehicleIds.slice(i, i + HANDOVER_IDS_PER_REQUEST);
    const page = await readAll<DriverAssignment>((from, to) =>
      supabase
        .from("vehicle_assignments")
        .select("employee_id, vehicle_id, assigned_at, released_at, start_known")
        .in("organization_id", orgIds)
        .in("vehicle_id", part)
        .or(`released_at.is.null,released_at.gte.${addDays(dayBefore, -1)}`)
        .order("id")
        .range(from, to),
    );
    if (page.error) {
      console.error("[fleet] handover journal assignments:", page.error.message);
      return { data: [], error: page.error };
    }
    out.push(...page.data);
  }
  return { data: out, error: null };
}
