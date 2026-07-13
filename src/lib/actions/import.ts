"use server";

// Импорт данных из файла: один вызов пишет все подтверждённые разделы в
// правильном порядке (сотрудники → туры → машины → топливо → отпуска →
// повреждения), чтобы перекрёстные ссылки (водитель↔машина↔тур) сошлись.
// Каждый раздел проверяет право редактирования своего модуля; insert-only,
// существующие записи не трогаем.

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { zoneLabelKey } from "@/lib/fleet/damage-marks";
import { aggregateFuelMonths } from "@/lib/import/aggregate";
import type {
  ImportPayload,
  ImportSummary,
  SectionSummary,
  VehicleCandidate,
  EmployeeCandidate,
  FuelCandidate,
  LeaveCandidate,
  DamageCandidate,
} from "@/lib/import/schema";

const norm = (s: string) => s.toUpperCase().replace(/\s+/g, "");

type Db = Awaited<ReturnType<typeof createClient>>;

function section(): SectionSummary {
  return { inserted: 0, skipped: 0, duplicates: [], errors: [] };
}

async function employeeMap(supabase: Db, orgId: string): Promise<Map<string, string>> {
  const { data } = await supabase
    .from("employees")
    .select("id, full_name, employee_code")
    .eq("organization_id", orgId);
  const map = new Map<string, string>();
  for (const e of data ?? []) {
    if (e.full_name) map.set(norm(e.full_name), e.id);
    if (e.employee_code) map.set(norm(e.employee_code), e.id);
  }
  return map;
}

async function vehicleMap(supabase: Db, orgId: string): Promise<Map<string, string>> {
  const { data } = await supabase
    .from("vehicles")
    .select("id, plate_number, fleet_number")
    .eq("organization_id", orgId);
  const map = new Map<string, string>();
  for (const v of data ?? []) {
    if (v.plate_number) map.set(norm(v.plate_number), v.id);
    if (v.fleet_number) map.set(norm(v.fleet_number), v.id);
  }
  return map;
}

async function importEmployees(
  supabase: Db,
  session: SessionContext,
  rows: EmployeeCandidate[],
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  const existing = await employeeMap(supabase, orgId);
  const seen = new Set<string>();

  for (const r of rows) {
    const name = r.full_name?.trim();
    if (!name) {
      out.skipped++;
      continue;
    }
    const key = norm(name);
    if (existing.has(key) || seen.has(key)) {
      out.duplicates.push(name);
      out.skipped++;
      continue;
    }
    seen.add(key);
    const { data: inserted, error } = await supabase
      .from("employees")
      .insert({
        organization_id: orgId,
        full_name: name,
        employee_code: r.employee_code?.trim() || key.slice(0, 12),
        // phone/text-поля в employees not null default '' — null их ломает
        phone: r.phone ?? "",
        employed_since: r.employed_since ?? null,
        employment_type: r.employment_type ?? "unknown",
        is_driver: true,
        is_active: true,
      })
      .select("id")
      .single();
    if (error || !inserted) {
      out.errors.push(`${name}: ${error?.message ?? "insert failed"}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
    if (r.ausweis_number) {
      // Ausweis — документ сотрудника; ошибка не валит импорт.
      const { error: docErr } = await supabase.from("employee_documents").insert({
        organization_id: orgId,
        employee_id: inserted.id,
        doc_type: "ausweis",
        number: r.ausweis_number,
      });
      if (docErr) out.errors.push(`${name} (Ausweis): ${docErr.message}`);
    }
  }
  return out;
}

async function ensureTours(
  supabase: Db,
  orgId: string,
  tourNumbers: string[],
  errors: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const { data } = await supabase
    .from("tours")
    .select("id, tour_number")
    .eq("organization_id", orgId);
  for (const tr of data ?? []) map.set(norm(tr.tour_number), tr.id);

  for (const number of new Set(tourNumbers.map((n) => n.trim()).filter(Boolean))) {
    if (map.has(norm(number))) continue;
    const { data: ins, error } = await supabase
      .from("tours")
      .insert({ organization_id: orgId, tour_number: number, is_active: true })
      .select("id")
      .single();
    if (error || !ins) errors.push(`Tour ${number}: ${error?.message ?? "insert failed"}`);
    else map.set(norm(number), ins.id);
  }
  return map;
}

async function importVehiclesSection(
  supabase: Db,
  session: SessionContext,
  rows: VehicleCandidate[],
  employees: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;

  // Дубликаты ловим по госномеру: номер в парке теперь выдаёт БД автоматически
  // (миграция 063), в файле его может не быть вовсе.
  const { data: existing } = await supabase
    .from("vehicles")
    .select("plate_number")
    .eq("organization_id", orgId);
  const taken = new Set((existing ?? []).map((v) => norm(v.plate_number ?? "")));
  const seen = new Set<string>();
  const tours = await ensureTours(
    supabase,
    orgId,
    rows.map((r) => r.tour_number ?? ""),
    out.errors,
  );

  for (const r of rows) {
    // fleet — ярлык строки для ошибок/дублей (госномер или номер из файла).
    const fleet = (r.plate_number || r.fleet_number || "").trim();
    if (!fleet) {
      out.skipped++;
      continue;
    }
    const key = norm(fleet);
    if (taken.has(key) || seen.has(key)) {
      out.duplicates.push(fleet);
      out.skipped++;
      continue;
    }
    seen.add(key);
    const odo = r.current_odometer ?? 0;
    const driverId = r.driver_ref ? employees.get(norm(r.driver_ref)) : undefined;
    const { data: inserted, error } = await supabase
      .from("vehicles")
      .insert({
        organization_id: orgId,
        plate_number: r.plate_number || fleet,
        vehicle_type: "van",
        vehicle_class: r.vehicle_class ?? "N1",
        fuel_type: r.fuel_type ?? "diesel",
        make: r.make ?? "",
        model: r.model ?? "",
        year: r.year ?? null,
        vin: r.vin ?? null,
        current_odometer: odo,
        last_service_odometer: odo,
        service_interval_km: 30000,
        status: "active",
        avg_fuel_consumption: r.avg_fuel_consumption ?? null,
        warranty_expires_at: r.warranty_until ?? null,
        assigned_employee_id: driverId ?? null,
        tour_id: r.tour_number ? (tours.get(norm(r.tour_number)) ?? null) : null,
        has_scanner: false,
        has_fire_extinguisher: false,
        has_cargo_net: false,
        has_blaue_mappe: false,
      })
      .select("id")
      .single();
    if (error || !inserted) {
      // Один водитель — одна машина: конфликт уникального индекса не должен
      // валить всю строку — пробуем без закрепления.
      if (driverId && error?.message.includes("vehicles_unique_active_driver")) {
        out.errors.push(`${fleet}: driver already assigned elsewhere`);
        const { error: retryErr } = await supabase.from("vehicles").insert({
          organization_id: orgId,
          plate_number: r.plate_number || fleet,
          vehicle_type: "van",
          vehicle_class: r.vehicle_class ?? "N1",
          fuel_type: r.fuel_type ?? "diesel",
          make: r.make ?? "",
          model: r.model ?? "",
          year: r.year ?? null,
          vin: r.vin ?? null,
          current_odometer: odo,
          last_service_odometer: odo,
          service_interval_km: 30000,
          status: "active",
          avg_fuel_consumption: r.avg_fuel_consumption ?? null,
          warranty_expires_at: r.warranty_until ?? null,
          has_scanner: false,
          has_fire_extinguisher: false,
          has_cargo_net: false,
          has_blaue_mappe: false,
        });
        if (retryErr) {
          out.errors.push(`${fleet}: ${retryErr.message}`);
          out.skipped++;
          continue;
        }
        out.inserted++;
        continue;
      }
      out.errors.push(`${fleet}: ${error?.message ?? "insert failed"}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
    if (r.tuv_until) {
      // TÜV/HU — срок в документах ТС; ошибка не валит импорт.
      const { error: docErr } = await supabase.from("vehicle_documents").insert({
        organization_id: orgId,
        vehicle_id: inserted.id,
        doc_type: "tuv_hu",
        expires_on: r.tuv_until,
      });
      if (docErr) out.errors.push(`${fleet} (TÜV): ${docErr.message}`);
    }
  }
  return out;
}

async function importFuelSection(
  supabase: Db,
  session: SessionContext,
  rows: FuelCandidate[],
  vehicles: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;

  const { months, unmatched } = aggregateFuelMonths(rows, (ref) =>
    vehicles.get(norm(ref)),
  );
  for (const ref of unmatched) out.errors.push(`Vehicle not found: ${ref}`);
  out.skipped += unmatched.length;

  // Существующие месяцы — в отчёт как дубли (по-человечески, не молча).
  const { data: existingMonths } = await supabase
    .from("fuel_entries")
    .select("vehicle_id, period_month")
    .eq("organization_id", orgId);
  const existingKeys = new Set(
    (existingMonths ?? []).map((e) => `${e.vehicle_id}:${e.period_month}`),
  );
  const refById = new Map([...vehicles.entries()].map(([ref, id]) => [id, ref]));
  const fresh = months.filter((m) => {
    if (existingKeys.has(`${m.vehicleId}:${m.periodMonth}`)) {
      out.duplicates.push(
        `${refById.get(m.vehicleId) ?? m.vehicleId} ${m.periodMonth.slice(0, 7)}`,
      );
      out.skipped++;
      return false;
    }
    return true;
  });

  const toInsert = fresh.map((m) => ({
    organization_id: orgId,
    vehicle_id: m.vehicleId,
    period_month: m.periodMonth,
    odometer: m.odometer,
    liters: m.liters,
    recorded_by: session.userId,
    comment: "import",
  }));

  if (toInsert.length) {
    // unique (vehicle_id, period_month): существующие месяцы не трогаем.
    const { error } = await supabase
      .from("fuel_entries")
      .upsert(toInsert, { onConflict: "vehicle_id,period_month", ignoreDuplicates: true });
    if (error) {
      out.errors.push(error.message);
      out.skipped += toInsert.length;
      return out;
    }
    out.inserted = toInsert.length;
  }
  return out;
}

async function importLeavesSection(
  supabase: Db,
  session: SessionContext,
  rows: LeaveCandidate[],
  employees: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;

  const { data: existing } = await supabase
    .from("leaves")
    .select("employee_id, starts_on")
    .eq("organization_id", orgId);
  const dup = new Set((existing ?? []).map((l) => `${l.employee_id}:${l.starts_on}`));

  for (const r of rows) {
    const eid = r.employee_ref ? employees.get(norm(r.employee_ref)) : undefined;
    if (!eid) {
      out.errors.push(`Employee not found: ${r.employee_ref ?? "?"}`);
      out.skipped++;
      continue;
    }
    if (!r.starts_on || !r.ends_on) {
      out.skipped++;
      continue;
    }
    const key = `${eid}:${r.starts_on}`;
    if (dup.has(key)) {
      out.duplicates.push(`${r.employee_ref} ${r.starts_on}`);
      out.skipped++;
      continue;
    }
    dup.add(key);
    const { error } = await supabase.from("leaves").insert({
      organization_id: orgId,
      employee_id: eid,
      leave_type: r.leave_type ?? "vacation",
      starts_on: r.starts_on,
      ends_on: r.ends_on,
      status: "approved",
      note: r.note ?? "import",
      created_by: session.userId,
    });
    if (error) {
      out.errors.push(`${r.employee_ref}: ${error.message}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
  }
  return out;
}

async function importDamagesSection(
  supabase: Db,
  session: SessionContext,
  rows: DamageCandidate[],
  vehicles: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  const locale = resolveLocale(session.profile?.locale);

  // Только открытые повреждения: закрытые без записи о ремонте вводили бы в
  // заблуждение (история ремонтов ведётся отдельным модулем).
  const open = rows.filter((r) => r.resolved !== true);
  out.skipped += rows.length - open.length;

  const byVehicle = new Map<string, DamageCandidate[]>();
  for (const r of open) {
    const vid = r.vehicle_ref ? vehicles.get(norm(r.vehicle_ref)) : undefined;
    if (!vid) {
      out.errors.push(`Vehicle not found: ${r.vehicle_ref ?? "?"}`);
      out.skipped++;
      continue;
    }
    if (!r.view || !r.zone_id) {
      out.errors.push(`${r.vehicle_ref}: zone not recognized — add manually`);
      out.skipped++;
      continue;
    }
    const list = byVehicle.get(vid) ?? [];
    list.push(r);
    byVehicle.set(vid, list);
  }

  for (const [vehicleId, marks] of byVehicle) {
    // Черновик → метки → submitted; при ошибке черновик удаляем (как в мастере).
    const { data: inspection, error: insErr } = await supabase
      .from("vehicle_damage_inspections")
      .insert({
        organization_id: orgId,
        vehicle_id: vehicleId,
        created_by: session.userId,
        status: "draft",
      })
      .select("id")
      .single();
    if (insErr || !inspection) {
      out.errors.push(insErr?.message ?? "inspection insert failed");
      out.skipped += marks.length;
      continue;
    }
    const rollback = async () => {
      await supabase.from("vehicle_damage_inspections").delete().eq("id", inspection.id);
    };

    const markRows = marks.map((m) => {
      const labelKey = zoneLabelKey(m.view!, m.zone_id!);
      return {
        organization_id: orgId,
        inspection_id: inspection.id,
        view: m.view,
        zone_id: m.zone_id,
        label: labelKey ? t(locale, labelKey) : m.zone_id,
        damage_type: m.damage_type ?? "other",
        mark_kind: "zone",
        points: null,
        severity: m.severity ?? null,
        comment: m.description ?? null,
        photo_url: null,
        source: "ai",
      };
    });
    const { error: marksErr } = await supabase
      .from("vehicle_damage_marks")
      .insert(markRows);
    if (marksErr) {
      await rollback();
      out.errors.push(marksErr.message);
      out.skipped += marks.length;
      continue;
    }
    const { error: submitErr } = await supabase
      .from("vehicle_damage_inspections")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("id", inspection.id);
    if (submitErr) {
      await rollback();
      out.errors.push(submitErr.message);
      out.skipped += marks.length;
      continue;
    }
    out.inserted += marks.length;
  }
  return out;
}

/** Единый коммит всех подтверждённых разделов в порядке зависимостей. */
export async function importAll(payload: ImportPayload): Promise<ImportSummary> {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) throw new Error("Unauthorized");
  const supabase = await createClient();
  const orgId = session.organization.id;
  const summary: ImportSummary = {};

  const denied = (rows: unknown[]): SectionSummary => ({
    inserted: 0,
    skipped: rows.length,
    duplicates: [],
    errors: ["no permission"],
  });

  if (payload.employees.length) {
    summary.employees = canEditModule(session, "hr")
      ? await importEmployees(supabase, session, payload.employees)
      : denied(payload.employees);
  }

  // Карта сотрудников — после их импорта (для закрепления водителей и отпусков)
  const employees =
    payload.vehicles.length || payload.leaves.length
      ? await employeeMap(supabase, orgId)
      : new Map<string, string>();

  if (payload.vehicles.length) {
    summary.vehicles = canEditModule(session, "fleet")
      ? await importVehiclesSection(supabase, session, payload.vehicles, employees)
      : denied(payload.vehicles);
  }

  const vehicles =
    payload.fuel.length || payload.damages.length
      ? await vehicleMap(supabase, orgId)
      : new Map<string, string>();

  if (payload.fuel.length) {
    summary.fuel = canEditModule(session, "fuel")
      ? await importFuelSection(supabase, session, payload.fuel, vehicles)
      : denied(payload.fuel);
  }

  if (payload.leaves.length) {
    summary.leaves = canEditModule(session, "scheduling")
      ? await importLeavesSection(supabase, session, payload.leaves, employees)
      : denied(payload.leaves);
  }

  if (payload.damages.length) {
    summary.damages =
      canEditModule(session, "inspection") || canEditModule(session, "fleet")
        ? await importDamagesSection(supabase, session, payload.damages, vehicles)
        : denied(payload.damages);
  }

  revalidatePath("/", "layout");
  return summary;
}
