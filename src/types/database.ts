export type MemberRole =
  | "admin"
  | "operations"
  | "fleet"
  | "maintenance"
  | "claims"
  | "hr"
  | "foreman";

export type VehicleStatus =
  | "active"
  | "at_base"
  | "in_maintenance"
  | "out_of_service"
  | "reserved";

export type VehicleType = "van" | "truck_small" | "truck_large" | "other";

export type HealthStatus = "green" | "yellow" | "red";

export type ModuleKey =
  | "fleet"
  | "fuel"
  | "inspection"
  | "maintenance"
  | "claims"
  | "hr"
  | "scheduling"
  | "chat"
  | "reports"
  | "compliance";

export type ModuleAccess = Partial<Record<ModuleKey, boolean>>;

export const MODULE_KEYS: ModuleKey[] = [
  "fleet",
  "fuel",
  "inspection",
  "maintenance",
  "claims",
  "hr",
  "scheduling",
  "chat",
  "reports",
  "compliance",
];

export const ROLE_DEFAULT_MODULES: Record<MemberRole, ModuleAccess> = {
  admin: Object.fromEntries(MODULE_KEYS.map((k) => [k, true])) as ModuleAccess,
  operations: { fleet: true, scheduling: true, fuel: true, reports: true },
  fleet: { fleet: true, inspection: true },
  maintenance: { fleet: true, maintenance: true },
  claims: { claims: true, reports: true },
  hr: { hr: true, fleet: true },
  foreman: { fleet: true, chat: true },
};

export interface Organization {
  id: string;
  name: string;
  vehicle_limit: number;
  created_at: string;
}

export interface Profile {
  id: string;
  full_name: string;
  locale: string;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  id: string;
  organization_id: string;
  user_id: string;
  role: MemberRole;
  module_access: ModuleAccess;
  is_active: boolean;
  created_at: string;
}

export interface Employee {
  id: string;
  organization_id: string;
  full_name: string;
  employee_code: string | null;
  is_driver: boolean;
  is_active: boolean;
  created_at: string;
}

export interface Vehicle {
  id: string;
  organization_id: string;
  fleet_number: string;
  plate_number: string;
  vehicle_type: VehicleType;
  make: string;
  model: string;
  year: number | null;
  vin: string | null;
  current_odometer: number;
  last_service_odometer: number;
  service_interval_km: number;
  status: VehicleStatus;
  avg_fuel_consumption: number | null;
  assigned_employee_id: string | null;
  gls_tour_number: string | null;
  postal_code: string | null;
  geo_zone: string | null;
  warranty_expires_at: string | null;
  warranty_dealer_name: string | null;
  has_scanner: boolean;
  has_fire_extinguisher: boolean;
  has_cargo_net: boolean;
  has_blaue_mappe: boolean;
  equipment_custom: Record<string, unknown>;
  is_archived: boolean;
  archived_at: string | null;
  replacement_suggested_vehicle_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface VehicleHealth {
  id: string;
  organization_id: string;
  fleet_number: string;
  plate_number: string;
  status: VehicleStatus;
  current_odometer: number;
  last_service_odometer: number;
  service_interval_km: number;
  km_until_service: number;
  health_status: HealthStatus;
  next_service_odometer: number;
}

export interface Notification {
  id: string;
  organization_id: string;
  vehicle_id: string | null;
  kind: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  organization_id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  actor_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface AiUsage {
  id: string;
  organization_id: string;
  period_month: string;
  conversation_count: number;
  created_at: string;
  updated_at: string;
}

export interface SessionContext {
  userId: string;
  email: string;
  profile: Profile | null;
  membership: OrganizationMember | null;
  organization: Organization | null;
}
