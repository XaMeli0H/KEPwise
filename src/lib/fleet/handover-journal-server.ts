// Чтение подписанных актов передачи машин за период — для экрана «История передач машин»
// (/fleet/handovers, 03.11). Сборка строк и итог — чистый handover-journal.ts; здесь
// только база. Читаем как человек (RLS): право то же, что у списка парка — «Автопарк»
// хотя бы на просмотр, и акты чужих локаций политика не отдаст.
import "server-only";

import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { dateIn } from "@/lib/i18n/datetime";
import { addDays } from "@/lib/fuel-audit/period";
import { authorNames } from "@/lib/auth/authors";
import { loadActOdometerState, type ActOdometerFix } from "@/lib/fleet/act-odometer";
import { collectVehicleHandoverEvents, type JournalHandoverRow, type VehicleHandoverEvent } from "./handover-journal";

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
};

export async function loadVehicleHandoverJournal(p: {
  orgId: string;
  /** Локации компании с правом читателя: имена сотрудников после переезда живут там. */
  orgIds: string[];
  period: { from: string; to: string };
  tz: string | null | undefined;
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

  const [vehicles, employees, authors, odo, hashPages] = await Promise.all([
    vehicleIds.length
      ? readAll<{ id: string; plate_number: string }>((from, to) =>
          supabase.from("vehicles").select("id, plate_number").in("organization_id", orgIds).in("id", vehicleIds).order("id").range(from, to),
        )
      : Promise.resolve({ data: [] as { id: string; plate_number: string }[], error: null }),
    employeeIds.length
      ? readAll<{ id: string; full_name: string }>((from, to) =>
          supabase.from("employees").select("id, full_name").in("organization_id", orgIds).in("id", employeeIds).order("id").range(from, to),
        )
      : Promise.resolve({ data: [] as { id: string; full_name: string }[], error: null }),
    authorNames(supabase, events.map((e) => e.recordedBy)),
    loadActOdometerState(supabase, orgId, ids),
    Promise.all(
      chunks.map((chunk) =>
        readAll<{ handover_id: string }>((from, to) =>
          supabase.from("vehicle_handover_report_hashes").select("handover_id").eq("organization_id", orgId).in("handover_id", chunk).order("handover_id").range(from, to),
        ),
      ),
    ),
  ]);
  for (const e of [vehicles.error, employees.error]) if (e) console.error("[fleet] handover journal names:", e.message);
  const reported = new Set<string>();
  for (const page of hashPages) {
    if (page.error) console.error("[fleet] handover journal reports:", page.error.message);
    for (const r of page.data) reported.add(r.handover_id);
  }

  return {
    events,
    // Машина — госномером: внутренний номер парка в передачах не показываем (23.10).
    vehicles: new Map(vehicles.data.map((v) => [v.id, v.plate_number])),
    employees: new Map(employees.data.map((e) => [e.id, e.full_name])),
    authors,
    odometerFixes: odo.fixes,
    reported,
  };
}
