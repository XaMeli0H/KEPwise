// src/lib/import/schema.ts — shared shapes for import candidates (client + server).
import type { VehicleClass, VehicleFuelType } from "@/types/database";
import type {
  DamageSeverity,
  DamageType,
  VehicleView,
} from "@/types/vehicle-inspection";

/** Разделы результата анализа: файл может содержать несколько сущностей сразу. */
export const IMPORT_SECTIONS = [
  "vehicles",
  "employees",
  "fuel",
  "leaves",
  "damages",
] as const;
export type ImportSection = (typeof IMPORT_SECTIONS)[number];

/** Серверные пометки анализа: дубль и список незаполненных полезных полей. */
type Dup = { duplicate?: boolean; missing?: string[] };

export type VehicleCandidate = Dup & {
  fleet_number?: string;
  plate_number?: string;
  vin?: string;
  make?: string;
  model?: string;
  vehicle_class?: VehicleClass;
  fuel_type?: VehicleFuelType;
  year?: number;
  current_odometer?: number;
  avg_fuel_consumption?: number;
  warranty_until?: string; // YYYY-MM-DD
  tuv_until?: string; // YYYY-MM-DD → vehicle_documents (tuv_hu)
  driver_ref?: string; // имя/код водителя → vehicles.assigned_employee_id
  tour_number?: string; // → tours (создаётся при отсутствии) + vehicles.tour_id
};

export type EmployeeCandidate = Dup & {
  full_name?: string;
  employee_code?: string;
  phone?: string;
  employed_since?: string; // YYYY-MM-DD
  employment_type?: "full_time" | "part_time" | "mini_job" | "unknown";
  ausweis_number?: string; // → employee_documents (doc_type 'ausweis')
  vehicle_ref?: string; // закреплённая машина (номер/бортовой)
};

export type FuelCandidate = Dup & {
  vehicle_ref?: string; // plate or fleet number used to match an existing vehicle
  period_month?: string; // normalized to YYYY-MM (из дат отдельных заправок)
  odometer?: number;
  liters?: number;
};

export type LeaveCandidate = Dup & {
  employee_ref?: string; // имя/код сотрудника
  starts_on?: string; // YYYY-MM-DD
  ends_on?: string; // YYYY-MM-DD
  leave_type?: "vacation" | "unpaid" | "other";
  note?: string;
};

export type DamageCandidate = Dup & {
  vehicle_ref?: string;
  description?: string;
  damage_type?: DamageType;
  view?: VehicleView;
  zone_id?: string; // из каталога зон эскиза
  severity?: DamageSeverity;
  driver_ref?: string;
  noted_on?: string; // YYYY-MM-DD
  resolved?: boolean;
};

export type AnalyzeResult = {
  confidence: number; // 0..1
  notes: string;
  vehicles: VehicleCandidate[];
  employees: EmployeeCandidate[];
  fuel: FuelCandidate[];
  leaves: LeaveCandidate[];
  damages: DamageCandidate[];
};

export type SectionSummary = {
  inserted: number;
  skipped: number;
  /** Что пропущено именно как дубль (человекочитаемые ссылки). */
  duplicates: string[];
  errors: string[];
};

export type ImportSummary = Partial<Record<ImportSection, SectionSummary>>;

/** Отфильтрованный по чекбоксам набор кандидатов на запись. */
export type ImportPayload = {
  vehicles: VehicleCandidate[];
  employees: EmployeeCandidate[];
  fuel: FuelCandidate[];
  leaves: LeaveCandidate[];
  damages: DamageCandidate[];
};
