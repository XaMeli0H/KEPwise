// Единый таймлайн истории одной машины: назначения водителей, смены статуса
// (ТО/ремонт/поломка), обходы, ремонты, пробег. Источник для «кто был за рулём в
// дату X» (для пересылки штрафов) и общей картины по авто.
import { createClient } from "@/lib/supabase/server";
import { authorNames } from "@/lib/auth/authors";
import { t, type Locale } from "@/lib/i18n/messages";

const STATUS_KEY: Record<string, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

export type VehicleHistoryEvent = {
  sort: string; // ISO для сортировки (desc)
  date: string; // YYYY-MM-DD для показа
  icon: string;
  title: string;
  detail: string;
};

export type VehicleHistory = {
  vehicle: {
    id: string;
    plate_number: string;
    fleet_number: string;
    make: string;
    model: string;
  };
  currentDriver: string | null;
  events: VehicleHistoryEvent[];
};

const day = (iso: string) => (iso ?? "").slice(0, 10);

export async function getVehicleHistory(
  orgId: string,
  vehicleId: string,
  locale: Locale,
): Promise<VehicleHistory | null> {
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, fleet_number, make, model, assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .single();
  if (!vehicle) return null;

  const [assignments, statusEvents, inspections, repairs, odo, employees] = await Promise.all([
    supabase
      .from("vehicle_assignments")
      .select("employee_id, assigned_at, released_at")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .order("assigned_at", { ascending: false }),
    supabase
      .from("vehicle_status_events")
      .select("new_status, event_type, comment, created_at")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    supabase
      .from("vehicle_inspections")
      .select("inspected_on, condition, notes")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    supabase
      .from("repairs")
      .select("occurred_on, severity, description, status")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    supabase
      .from("vehicle_odometer_entries")
      .select("odometer, comment, created_at, recorded_by")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
  ]);

  const nameById = new Map(
    (employees.data ?? []).map((e) => [e.id as string, e.full_name as string]),
  );
  const events: VehicleHistoryEvent[] = [];

  // Назначения водителей — периоды (для «кто был за рулём в дату X»).
  let hasOpenAssignment = false;
  for (const a of assignments.data ?? []) {
    const name = nameById.get(a.employee_id as string) ?? "—";
    const from = day(a.assigned_at as string);
    const to = a.released_at ? day(a.released_at as string) : t(locale, "historyNow");
    if (!a.released_at) hasOpenAssignment = true;
    events.push({
      sort: a.assigned_at as string,
      date: from,
      icon: "👤",
      title: name,
      detail: `${from} → ${to}`,
    });
  }
  // Если текущий водитель есть, но открытой записи назначения ещё нет (старые данные
  // до журналирования) — показываем его как действующего, чтобы шапка была корректной.
  const currentDriver = vehicle.assigned_employee_id
    ? nameById.get(vehicle.assigned_employee_id as string) ?? null
    : null;
  if (currentDriver && !hasOpenAssignment) {
    events.push({
      sort: new Date().toISOString(),
      date: t(locale, "historyNow"),
      icon: "👤",
      title: currentDriver,
      detail: t(locale, "historyNow"),
    });
  }

  for (const s of statusEvents.data ?? []) {
    const et = s.event_type as string;
    const reasonKey =
      et === "breakdown"
        ? "reasonBreakdown"
        : et === "accident"
          ? "reasonAccident"
          : et === "scheduled"
            ? "reasonScheduled"
            : null;
    const icon = et === "breakdown" ? "⚠️" : et === "accident" ? "🚗" : et === "scheduled" ? "🛠" : "🚦";
    const statusLabel = t(locale, STATUS_KEY[s.new_status as string] ?? "outOfService");
    const title = reasonKey ? t(locale, reasonKey) : statusLabel;
    // Для причинных событий показываем, в какой статус перешла машина: «→ Простой».
    const detail = [reasonKey ? `→ ${statusLabel}` : "", (s.comment as string) || ""]
      .filter(Boolean)
      .join(" · ");
    events.push({ sort: s.created_at as string, date: day(s.created_at as string), icon, title, detail });
  }

  for (const ins of inspections.data ?? []) {
    const cond = ins.condition != null ? `${ins.condition}/10` : "";
    events.push({
      sort: ins.inspected_on as string,
      date: ins.inspected_on as string,
      icon: "🧰",
      title: t(locale, "walkaround"),
      detail: [cond, ins.notes as string].filter(Boolean).join(" · "),
    });
  }

  for (const r of repairs.data ?? []) {
    events.push({
      sort: r.occurred_on as string,
      date: r.occurred_on as string,
      icon: "🔧",
      title: (r.description as string) || t(locale, "maintenance"),
      detail: t(locale, r.severity === "major" ? "repairMajor" : "repairMinor"),
    });
  }

  const odoAuthors = await authorNames(
    supabase,
    (odo.data ?? []).map((o) => o.recorded_by as string | null),
  );
  for (const o of odo.data ?? []) {
    const author = odoAuthors.get((o.recorded_by as string) ?? "") ?? "";
    events.push({
      sort: o.created_at as string,
      date: day(o.created_at as string),
      icon: "🧭",
      title: `${o.odometer} km`,
      detail: [(o.comment as string) || "", author ? `👤 ${author}` : ""]
        .filter(Boolean)
        .join(" · "),
    });
  }

  events.sort((a, b) => (b.sort ?? "").localeCompare(a.sort ?? ""));

  return {
    vehicle: {
      id: vehicle.id as string,
      plate_number: vehicle.plate_number as string,
      fleet_number: vehicle.fleet_number as string,
      make: vehicle.make as string,
      model: vehicle.model as string,
    },
    currentDriver,
    events,
  };
}
