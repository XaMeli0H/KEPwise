// src/lib/import/schema.ts — shared shapes for import candidates (client + server).
import type { VehicleClass } from "@/types/database";

export type ImportEntity = "vehicles" | "fuel" | "unknown";

export type VehicleCandidate = {
  fleet_number?: string;
  plate_number?: string;
  vin?: string;
  make?: string;
  model?: string;
  vehicle_class?: VehicleClass;
  year?: number;
  current_odometer?: number;
};

export type FuelCandidate = {
  vehicle_ref?: string; // plate or fleet number used to match an existing vehicle
  period_month?: string; // normalized to YYYY-MM
  odometer?: number;
  liters?: number;
};

export type AnalyzeResult = {
  entity: ImportEntity;
  confidence: number; // 0..1
  notes: string;
  vehicles: VehicleCandidate[];
  fuel: FuelCandidate[];
};

export type ImportSummary = {
  inserted: number;
  skipped: number;
  errors: string[];
};
