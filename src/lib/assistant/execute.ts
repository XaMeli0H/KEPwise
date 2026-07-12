// Исполнение инструментов ассистента. Чтение — сразу (RLS-клиент сессии),
// запись — только сборка предложения: пишет пользователь кнопкой на карточке
// через существующий server action. Здесь insert/update НЕТ.
import { createClient } from "@/lib/supabase/server";
import { getInspectionOverview } from "@/lib/inspection/query";
import { getFuelOverview } from "@/lib/fuel/query";
import { getOpenVehicleTasks } from "@/lib/vehicle-tasks/query";
import { getComplaints } from "@/lib/complaints/query";
import { getReminders } from "@/lib/reminders/query";
import { getPqKepSummary } from "@/lib/pqkep/query";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { t, type Locale } from "@/lib/i18n/messages";
import type { AssistantProposal } from "./chat-types";

const MAX_ROWS = 40; // защита контекста: длинные списки режем

// Тип отпуска → существующий i18n-ключ (тот же маппинг, что в leave-manager).
const LEAVE_KEY = { vacation: "vacation", unpaid: "unpaid", other: "otherLeave" } as const;

export type ExecResult = { ok: true; json: unknown } | { ok: false; error: string };

async function resolveVehicle(orgId: string, ref: string) {
  const supabase = await createClient();
  const needle = ref.trim().toLowerCase();
  const plain = needle.replace(/[\s-]/g, "");
  const { data } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model, status, current_odometer")
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  return (
    (data ?? []).find(
      (v) =>
        v.fleet_number.toLowerCase() === needle ||
        v.plate_number.toLowerCase().replace(/[\s-]/g, "") === plain,
    ) ?? null
  );
}

/** Один сотрудник по подстроке имени; неоднозначность возвращаем списком имён. */
async function resolveEmployee(orgId: string, name: string) {
  const supabase = await createClient();
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  const { data } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId)
    .is("archived_at", null);
  const hits = (data ?? []).filter((e) => e.full_name.toLowerCase().includes(needle));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) return null;
  return { ambiguous: hits.map((h) => h.full_name) };
}

/** Read-инструменты: имя → компактный JSON. Ошибка — текстом (Claude её перескажет). */
export async function executeReadTool(
  name: string,
  input: Record<string, unknown>,
  orgId: string,
): Promise<ExecResult> {
  const supabase = await createClient();
  try {
    switch (name) {
      case "list_vehicles": {
        const { data } = await supabase
          .from("vehicles")
          .select("fleet_number, plate_number, make, model, status, current_odometer")
          .eq("organization_id", orgId)
          .eq("is_archived", false)
          .order("fleet_number")
          .limit(MAX_ROWS);
        // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
        return {
          ok: true,
          json: (data ?? []).sort((a, b) => compareFleetNumbers(a.fleet_number, b.fleet_number)),
        };
      }
      case "get_vehicle": {
        const v = await resolveVehicle(orgId, String(input.vehicle ?? ""));
        if (!v) return { ok: false, error: "vehicle_not_found" };
        const tasks = (await getOpenVehicleTasks(orgId)).filter((tk) => tk.vehicle_id === v.id);
        return {
          ok: true,
          json: {
            fleet: v.fleet_number,
            plate: v.plate_number,
            make: v.make,
            model: v.model,
            status: v.status,
            odometer: v.current_odometer,
            open_tasks: tasks.map((x) => x.title),
          },
        };
      }
      case "list_inspections": {
        const rows = await getInspectionOverview(orgId);
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((r) => ({
            fleet: r.fleetNumber,
            plate: r.plateNumber,
            last: r.lastInspectedOn,
            due: r.due,
            daysUntil: r.daysUntil,
            condition: r.condition,
          })),
        };
      }
      case "list_fuel_overview": {
        const rows = await getFuelOverview(orgId);
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((f) => ({
            fleet: f.fleetNumber,
            month: f.latest?.periodMonth ?? null,
            liters: f.latest?.liters ?? null,
            lPer100: f.latest?.lPer100 ?? null,
            anomaly: f.latest?.anomaly ?? false,
          })),
        };
      }
      case "list_vehicle_tasks": {
        const rows = await getOpenVehicleTasks(orgId);
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((x) => ({
            fleet: x.fleet_number,
            title: x.title,
            due: x.due_date,
          })),
        };
      }
      case "list_employees": {
        const { data } = await supabase
          .from("employees")
          .select("full_name, is_driver")
          .eq("organization_id", orgId)
          .is("archived_at", null)
          .order("full_name")
          .limit(MAX_ROWS);
        return { ok: true, json: data ?? [] };
      }
      case "list_complaints": {
        const rows = await getComplaints(orgId);
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((c) => ({
            parcel: c.parcel_number,
            driver: c.driverName,
            occurred: c.occurred_on,
            type: c.type,
            overdue: c.overdue,
            gls: c.gls_status,
            internal: c.internal_status,
            value: c.value,
          })),
        };
      }
      case "complaints_stats": {
        const rows = await getComplaints(orgId);
        const byDriver = new Map<string, { count: number; value: number }>();
        const byType = new Map<string, number>();
        for (const c of rows) {
          const key = c.driverName || "—";
          const d = byDriver.get(key) ?? { count: 0, value: 0 };
          d.count += 1;
          d.value += c.value ?? 0;
          byDriver.set(key, d);
          byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
        }
        return {
          ok: true,
          json: {
            total: rows.length,
            byDriver: [...byDriver]
              .map(([driver, v]) => ({ driver, ...v }))
              .sort((a, b) => b.count - a.count)
              .slice(0, MAX_ROWS),
            byType: [...byType].map(([type, count]) => ({ type, count })),
          },
        };
      }
      case "vehicle_costs_summary": {
        // Затраты по авто: ремонты (работы+запчасти), топливо и пробег за
        // отслеживаемый период (разброс показаний одометра по всем источникам) —
        // чтобы убыточность считалась на километр, а не по абсолютным суммам.
        const [
          { data: vehicles },
          { data: repairs },
          { data: parts },
          { data: fuel },
          { data: odo },
        ] = await Promise.all([
          supabase
            .from("vehicles")
            .select("id, fleet_number, plate_number, current_odometer, year")
            .eq("organization_id", orgId)
            .eq("is_archived", false),
          supabase.from("repairs").select("id, vehicle_id, labor_cost").eq("organization_id", orgId),
          supabase.from("repair_parts").select("repair_id, cost").eq("organization_id", orgId),
          supabase.from("fuel_entries").select("vehicle_id, liters, odometer").eq("organization_id", orgId),
          supabase.from("vehicle_odometer_entries").select("vehicle_id, odometer").eq("organization_id", orgId),
        ]);
        const partsByRepair = new Map<string, number>();
        for (const p of parts ?? []) {
          partsByRepair.set(p.repair_id, (partsByRepair.get(p.repair_id) ?? 0) + (p.cost ?? 0));
        }
        return {
          ok: true,
          json: (vehicles ?? [])
            .map((v) => {
              const vr = (repairs ?? []).filter((r) => r.vehicle_id === v.id);
              const repairsCost = vr.reduce(
                (s, r) => s + (r.labor_cost ?? 0) + (partsByRepair.get(r.id) ?? 0),
                0,
              );
              const vFuel = (fuel ?? []).filter((f) => f.vehicle_id === v.id);
              const fuelLiters = vFuel.reduce((s, f) => s + (f.liters ?? 0), 0);
              // Пробег: разброс всех известных показаний (журнал одометра,
              // заправки, текущее значение). Одна точка → пробег неизвестен.
              const readings = [
                ...(odo ?? []).filter((o) => o.vehicle_id === v.id).map((o) => o.odometer),
                ...vFuel.map((f) => f.odometer),
                v.current_odometer,
              ].filter((n): n is number => typeof n === "number" && n > 0);
              const kmTracked =
                readings.length >= 2 ? Math.max(...readings) - Math.min(...readings) : null;
              return {
                fleet: v.fleet_number,
                plate: v.plate_number,
                year: v.year,
                odometer: v.current_odometer,
                kmTracked,
                repairsCount: vr.length,
                repairsCost,
                fuelLiters,
                costPerKm:
                  kmTracked && kmTracked > 0
                    ? Math.round((repairsCost / kmTracked) * 100) / 100
                    : null,
                fuelPer100km:
                  kmTracked && kmTracked > 0 && fuelLiters > 0
                    ? Math.round((fuelLiters / kmTracked) * 1000) / 10
                    : null,
              };
            })
            .slice(0, MAX_ROWS),
        };
      }
      case "list_reminders": {
        const rows = await getReminders(orgId);
        return {
          ok: true,
          json: rows.slice(0, MAX_ROWS).map((r) => ({
            category: r.category,
            title: r.title,
            detail: r.detail,
            severity: r.severity,
          })),
        };
      }
      case "list_leaves": {
        // Текущие и будущие отсутствия; прошедшие не тянем — контекст маленький.
        const today = new Date().toISOString().slice(0, 10);
        const { data } = await supabase
          .from("leaves")
          .select("leave_type, starts_on, ends_on, status, employee:employees(full_name)")
          .eq("organization_id", orgId)
          .gte("ends_on", today)
          .order("starts_on")
          .limit(MAX_ROWS);
        return {
          ok: true,
          json: (data ?? []).map((l) => ({
            employee:
              (l.employee as unknown as { full_name: string } | null)?.full_name ?? "—",
            type: l.leave_type,
            from: l.starts_on,
            to: l.ends_on,
            status: l.status,
            current: l.starts_on <= today,
          })),
        };
      }
      case "pqkep_summary": {
        const s = await getPqKepSummary(orgId);
        return {
          ok: true,
          json: {
            vehicles: s.vehicles,
            employeesByType: s.employees.byType,
            drivers: {
              total: s.drivers.total,
              withAusweis: s.drivers.withAusweis,
              missing: s.drivers.missing.map((m) => ({ name: m.name, reason: m.reason })),
            },
          },
        };
      }
      default:
        return { ok: false, error: `unknown_tool ${name}` };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

type ProposalResult =
  | { ok: true; proposal: Omit<AssistantProposal, "id"> }
  | { ok: false; error: string };

/** propose_*: валидация сущностей + локализованная карточка. Ничего не пишет. */
export async function buildProposal(
  name: string,
  input: Record<string, unknown>,
  orgId: string,
  locale: Locale,
): Promise<ProposalResult> {
  const L = (k: string) => t(locale, k);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const day = (v: unknown) => {
    const s = str(v);
    return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  };

  const needsVehicle = [
    "propose_add_inspection",
    "propose_add_fuel_entry",
    "propose_record_odometer",
    "propose_create_vehicle_task",
    "propose_add_repair",
  ].includes(name);
  let vehicle: Awaited<ReturnType<typeof resolveVehicle>> = null;
  if (needsVehicle) {
    vehicle = await resolveVehicle(orgId, String(input.vehicle ?? ""));
    if (!vehicle) return { ok: false, error: "vehicle_not_found" };
  }
  const vehicleField = vehicle
    ? [{ label: L("assistVehicle"), value: `${vehicle.fleet_number} · ${vehicle.plate_number}` }]
    : [];

  switch (name) {
    case "propose_add_inspection": {
      const inspectedOn = day(input.inspectedOn);
      if (!inspectedOn) return { ok: false, error: "invalid_date" };
      const equipment =
        typeof input.equipment === "object" && input.equipment !== null
          ? (input.equipment as Record<string, boolean>)
          : {};
      return {
        ok: true,
        proposal: {
          action: "add_inspection",
          fields: [
            ...vehicleField,
            { label: L("assistDate"), value: inspectedOn },
            ...(num(input.odometer) != null
              ? [{ label: L("assistOdometer"), value: `${input.odometer} km` }]
              : []),
            ...(num(input.condition) != null
              ? [{ label: L("assistCondition"), value: `${input.condition}/10` }]
              : []),
            ...(str(input.notes) ? [{ label: L("notes"), value: String(input.notes) }] : []),
          ],
          payload: {
            vehicleId: vehicle!.id,
            inspectedOn,
            odometer: num(input.odometer),
            condition: num(input.condition),
            equipment,
            notes: str(input.notes) ?? "",
          },
        },
      };
    }
    case "propose_add_fuel_entry": {
      const period = str(input.periodMonth);
      const odometer = num(input.odometer);
      const liters = num(input.liters);
      if (!period || !/^\d{4}-\d{2}/.test(period) || odometer == null || liters == null || liters <= 0) {
        return { ok: false, error: "invalid_payload" };
      }
      return {
        ok: true,
        proposal: {
          action: "add_fuel_entry",
          fields: [
            ...vehicleField,
            { label: L("assistMonth"), value: period.slice(0, 7) },
            { label: L("assistOdometer"), value: `${odometer} km` },
            { label: L("assistLiters"), value: `${liters} L` },
          ],
          payload: {
            vehicleId: vehicle!.id,
            periodMonth: period,
            odometer,
            liters,
            comment: str(input.comment) ?? "",
          },
        },
      };
    }
    case "propose_record_odometer": {
      const odometer = num(input.odometer);
      if (odometer == null || odometer < 0) return { ok: false, error: "invalid_payload" };
      return {
        ok: true,
        proposal: {
          action: "record_odometer",
          fields: [...vehicleField, { label: L("assistOdometer"), value: `${odometer} km` }],
          payload: { vehicleId: vehicle!.id, odometer, comment: str(input.comment) ?? "" },
        },
      };
    }
    case "propose_create_vehicle_task": {
      const title = str(input.title);
      const taskType = str(input.taskType);
      const allowed = ["tires", "prepare_sale", "cleaning", "inspection_prep", "document", "other"];
      if (!title || !taskType || !allowed.includes(taskType)) {
        return { ok: false, error: "invalid_payload" };
      }
      return {
        ok: true,
        proposal: {
          action: "create_vehicle_task",
          fields: [
            ...vehicleField,
            { label: L("assistTask"), value: title },
            ...(day(input.dueDate) ? [{ label: L("assistDue"), value: String(input.dueDate) }] : []),
          ],
          payload: {
            vehicleId: vehicle!.id,
            title,
            taskType,
            description: str(input.description) ?? "",
            dueDate: day(input.dueDate),
          },
        },
      };
    }
    case "propose_add_repair": {
      const occurredOn = day(input.occurredOn);
      const description = str(input.description);
      const laborCost = num(input.laborCost);
      if (!occurredOn || !description || laborCost == null || laborCost < 0) {
        return { ok: false, error: "invalid_payload" };
      }
      const severity = input.severity === "major" ? "major" : "minor";
      return {
        ok: true,
        proposal: {
          action: "add_repair",
          fields: [
            ...vehicleField,
            { label: L("assistDate"), value: occurredOn },
            { label: L("assistWork"), value: description },
            { label: L("assistCost"), value: `${laborCost} €` },
            ...(str(input.serviceName)
              ? [{ label: L("assistService"), value: String(input.serviceName) }]
              : []),
          ],
          payload: {
            vehicleId: vehicle!.id,
            occurredOn,
            severity,
            description,
            isExternal: Boolean(input.isExternal),
            serviceName: str(input.serviceName) ?? undefined,
            underWarranty: false,
            status: "done",
            laborCost,
            odometer: num(input.odometer),
          },
        },
      };
    }
    case "propose_add_complaint": {
      const occurredOn = day(input.occurredOn);
      const type = str(input.type);
      const description = str(input.description);
      const value = num(input.value);
      const allowed = ["damage", "loss", "delay", "other"];
      if (!occurredOn || !type || !allowed.includes(type) || !description || value == null || value < 0) {
        return { ok: false, error: "invalid_payload" };
      }
      // Водитель (с бумаги/из фразы) — опционально; неоднозначное имя не гадаем.
      let driver: { id: string; full_name: string } | null = null;
      const driverRef = str(input.driver);
      if (driverRef) {
        const emp = await resolveEmployee(orgId, driverRef);
        if (emp && !("ambiguous" in emp)) driver = emp;
      }
      return {
        ok: true,
        proposal: {
          action: "add_complaint",
          fields: [
            ...(str(input.parcelNumber)
              ? [{ label: L("assistParcel"), value: String(input.parcelNumber) }]
              : []),
            { label: L("assistDate"), value: occurredOn },
            { label: L("assistType"), value: type },
            { label: L("assistWork"), value: description },
            { label: L("assistCost"), value: `${value} €` },
            ...(driver ? [{ label: L("assistEmployee"), value: driver.full_name }] : []),
            ...(str(input.comment) ? [{ label: L("notes"), value: String(input.comment) }] : []),
          ],
          payload: {
            parcelNumber: str(input.parcelNumber) ?? "",
            driverId: driver?.id ?? null,
            occurredOn,
            type,
            description,
            value,
            glsStatus: "open",
            internalStatus: "open",
            comment: str(input.comment) ?? "",
          },
        },
      };
    }
    case "propose_add_vehicle": {
      const plateNumber = str(input.plateNumber);
      const make = str(input.make);
      const model = str(input.model);
      if (!plateNumber || !make || !model) {
        return { ok: false, error: "invalid_payload" };
      }
      // Дубликат по госномеру — отказ до карточки. Номер парка выдаёт БД сама.
      const dup = await resolveVehicle(orgId, plateNumber);
      if (dup) return { ok: false, error: `vehicle_already_exists: ${dup.fleet_number}` };
      const fuelType = ["diesel", "petrol", "electric"].includes(String(input.fuelType))
        ? (String(input.fuelType) as "diesel" | "petrol" | "electric")
        : "diesel";
      const vehicleClass = ["N1", "N2", "N3", "M1", "other"].includes(String(input.vehicleClass))
        ? String(input.vehicleClass)
        : "N1";
      const year = num(input.year);
      const odometer = num(input.odometer) ?? 0;
      return {
        ok: true,
        proposal: {
          action: "add_vehicle",
          fields: [
            { label: L("plateNumber"), value: plateNumber },
            { label: L("assistVehicle"), value: `${make} ${model}${year ? ` · ${year}` : ""}` },
            { label: L("fuelType"), value: `${fuelType} · ${vehicleClass}` },
            ...(odometer ? [{ label: L("assistOdometer"), value: `${odometer} km` }] : []),
            { label: L("fleetNumber"), value: L("fleetNumberAuto") },
          ],
          payload: {
            plate_number: plateNumber,
            vehicle_type: "van",
            vehicle_class: vehicleClass,
            make,
            model,
            year,
            current_odometer: odometer,
            // Точка отсчёта ТО = текущий пробег, чтобы новая машина не попадала
            // сразу в «просрочен сервис»; уточняется в карточке авто.
            last_service_odometer: odometer,
            service_interval_km: 15000,
            status: "active",
            fuel_type: fuelType,
            has_scanner: false,
            has_fire_extinguisher: false,
            has_cargo_net: false,
            has_blaue_mappe: false,
          },
        },
      };
    }
    case "propose_add_leave": {
      const emp = await resolveEmployee(orgId, String(input.employee ?? ""));
      if (!emp) return { ok: false, error: "employee_not_found" };
      if ("ambiguous" in emp) {
        return { ok: false, error: `employee_ambiguous: ${emp.ambiguous.join(", ")}` };
      }
      const startsOn = day(input.startsOn);
      const endsOn = day(input.endsOn);
      const leaveType = str(input.leaveType);
      const allowed = ["vacation", "unpaid", "other"];
      if (!startsOn || !endsOn || !leaveType || !allowed.includes(leaveType) || endsOn < startsOn) {
        return { ok: false, error: "invalid_payload" };
      }
      return {
        ok: true,
        proposal: {
          action: "add_leave",
          fields: [
            { label: L("assistEmployee"), value: emp.full_name },
            { label: L("assistType"), value: L(LEAVE_KEY[leaveType as "vacation" | "unpaid" | "other"]) },
            { label: L("assistPeriod"), value: `${startsOn} — ${endsOn}` },
          ],
          payload: {
            employee_id: emp.id,
            leave_type: leaveType,
            starts_on: startsOn,
            ends_on: endsOn,
            note: str(input.note) ?? "",
          },
        },
      };
    }
    default:
      return { ok: false, error: `unknown_tool ${name}` };
  }
}
