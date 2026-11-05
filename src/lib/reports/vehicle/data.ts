// Сырые данные досье машины (спек § 6, § 8). Каждый тип строки — ровно колонки,
// которые выбирает сборщик (collect-server.ts); nullability сверена с локальной
// базой 15.09. Метки времени (timestamptz) — как пришли из базы: перевод в
// календарный день компании делают построители разделов, не сборщик.
import type { PersonRow } from "@/lib/reports/people";
import type { DfzEventKind, FuelProduct, RepairKind, RepairStage, ServicePlanItem, VehicleOdometerEntry, VehicleServicePoint, WorkshopItemUnit } from "@/types/database";

export type VehicleRow = {
  id: string; organization_id: string; plate_number: string;
  make: string; model: string; year: number | null; vin: string | null; current_odometer: number;
  status: string; fuel_type: "diesel" | "petrol" | "electric"; assigned_employee_id: string | null;
  is_archived: boolean; archived_at: string | null; created_at: string;
};
export type AssignmentRow = { id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean; end_known: boolean };
export type HandoverRow = {
  id: string; from_employee_id: string | null; to_employee_id: string | null; odometer_km: number;
  reason: string; reason_note: string | null; fuel_percent: number | null; submitted_at: string | null;
  /** Исправление пробега акта (221) — собирается из журнала пробега, не из строки акта. */
  odometer_fix?: { correctKm: number | null; reason: string } | null;
};
/** Подпись акта передачи или осмотра; parent_id — handover_id или inspection_id. */
export type SignatureRow = { id: string; parent_id: string; role: string; signer_employee_id: string | null; signature_path: string; signed_at: string };
export type HandoverPhotoRow = { id: string; handover_id: string; photo_path: string; note: string | null };
export type DamageInspectionRow = {
  id: string;
  status: string;
  created_at: string;
  submitted_at: string | null;
  /** 'transfer' — снимок открытых отметок, перенесённый передачей из связанной фирмы (237): не акт. */
  origin?: "inspection" | "transfer";
  /** Фирма, из которой пришёл снимок (журнал передач); null — не установлена. */
  carried_from?: string | null;
};
export type DamageMarkRow = {
  id: string; inspection_id: string; view: string; zone_id: string; label: string; severity: string | null;
  comment: string | null; photo_url: string | null; damage_type: string | null; mark_kind: string | null; points: unknown;
};
export type CompletionRow = {
  inspection_id: string; fault: "ours" | "third_party" | "unknown"; culprit_employee_id: string | null;
  other_party_name: string; other_party_plate: string; other_party_insurer: string; repair_cost_estimate: number | null;
};
export type DamageRepairRow = { id: string; repaired_at: string; actual_cost: number | null; note: string | null; mark_ids: string[] };
/**
 * Точка журнала пробега. Источник берём типом самой таблицы, а не переписываем список
 * здесь: 157 добавила `monthly_round`, и копия списка в досье о ней не знала — подпись
 * источника выходила `undefined`, и это слово печаталось в документ, который лежит
 * десять лет и уходит страховой.
 */
export type OdometerRow = { odometer: number; recorded_at: string; source: VehicleOdometerEntry["source"] };
/**
 * Ремонт машины (247). `status` — этап: new / in_progress / done / cancelled. `kind` —
 * `recorded` («выполненная работа»): обычный завершённый ремонт для расходов и истории,
 * но машину с дороги не снимал. Отменённый ремонт остаётся в досье с причиной и в суммы
 * не входит.
 */
export type RepairRow = {
  id: string; occurred_on: string; description: string; status: RepairStage; kind: RepairKind; labor_cost: number;
  odometer: number | null; invoice_number: string; is_external: boolean; service_name: string; cancel_reason: string;
};
/**
 * Строка запчасти ремонта (247): живая (`removed_at is null`) — убранных сборщик не читает.
 * `price_known = false` — цену не знали при списании: в суммы не входит.
 */
export type RepairPartRow = {
  repair_id: string; name: string; quantity: number; unit: WorkshopItemUnit; unit_price: number; price_known: boolean;
  /** Точная сумма строки (279); у строк до 279 — quantity × unit_price. */
  line_total?: number | null;
};
/** Топливо машины за месяц и продукт (из заправок; старый месячный итог основного топлива — только там, где его заправок нет). */
export type FuelRow = { period_month: string; product: FuelProduct; /** Показание на конец месяца — только у старых итогов (source "entries"). */ odometer: number | null; liters: number; km: number | null; per100: number | null; source: "transactions" | "entries"; /** Км и расход месяца — пропорцией между показаниями: печатаются со знаком «~» (см. `MonthlyFuel.estimated`). */ estimated?: boolean };
export type DocumentRow = { doc_type: string; number: string | null; issued_on: string | null; expires_on: string | null; file_path: string | null };
export type PolicyRow = {
  id: string; organization_id: string; scope: "company" | "fleet" | "vehicle"; vehicle_id: string | null; kind: string;
  insurer: string; policy_number: string; starts_on: string | null; expires_on: string | null;
  status: "active" | "cancelled" | "expired"; coverage_amount: number | null; deductible: number | null;
};
/** Строка журнала Digitaler Fahrzeugschein (283) для раздела досье. */
export type DfzEventRow = {
  kind: DfzEventKind; employee_id: string | null; occurred_on: string; note: string; voided_at: string | null;
};
export type CheckRow = { inspected_on: string; odometer: number | null; condition: number | null; notes: string };
export type StatusEventRow = {
  previous_status: string | null;
  new_status: string;
  event_type: string;
  created_at: string;
  /** У событий передачи (237) — название другой фирмы. */
  comment?: string | null;
};
/**
 * ДТП машины (решение 28.09). Данных второй стороны нет, как и в досье сотрудника:
 * имя, адрес и страховщик чужой машины — дело о страховом случае (карточка ДТП,
 * Unfallbericht), а досье машины уходит покупателю и лизингу.
 */
export type VehicleAccidentRow = {
  id: string; occurred_at: string; driver_id: string | null; fault: string;
  insurer_reported_on: string | null; settled_on: string | null; report_path: string | null;
  voided_at: string | null;
};
/** Штраф машины (решение 28.09). */
export type VehicleFineRow = {
  id: string; occurred_at: string; kind: string; amount: number | null; authority: string; case_number: string;
  driver_id: string | null; driver_name: string; driver_unresolved: boolean; forwarded_on: string | null; paid_on: string | null;
  appealed_on: string | null; voided_at: string | null;
};
/** Переезд между локациями: from/to — id организаций из ответа move_vehicle_to_location. */
export type MoveRow = { created_at: string; from: string | null; to: string | null };

export type VehicleDossierData = {
  vehicle: VehicleRow;
  company: { id: string; name: string; timezone: string };
  /** id организации компании → имя локации (для переездов и полисов парка). */
  locationNames: Map<string, string>;
  people: PersonRow[];
  assignments: AssignmentRow[];
  handovers: HandoverRow[];
  handoverSignatures: SignatureRow[];
  handoverPhotos: HandoverPhotoRow[];
  handoverHashes: { handover_id: string; report_html_sha256: string }[];
  inspections: DamageInspectionRow[];
  marks: DamageMarkRow[];
  completions: CompletionRow[];
  damageSignatures: SignatureRow[];
  damageRepairs: DamageRepairRow[];
  /** Хеш акта осмотра (inspection_id) или акта ремонта повреждения (repair_id). */
  damageHashes: { inspection_id: string | null; repair_id: string | null; sha256: string }[];
  odometer: OdometerRow[];
  repairs: RepairRow[];
  repairParts: RepairPartRow[];
  servicePlanItems: ServicePlanItem[];
  servicePoints: VehicleServicePoint[];
  fuel: FuelRow[];
  documents: DocumentRow[];
  policies: PolicyRow[];
  checks: CheckRow[];
  statusEvents: StatusEventRow[];
  dfzEvents: DfzEventRow[];
  moves: MoveRow[];
  /**
   * Есть ли у запрашивающего право «ДТП и штрафы» в локации машины. false — строк
   * ДТП и штрафов не читали вовсе, разделы печатают пометку «нет права».
   */
  incidentsAllowed: boolean;
  accidents: VehicleAccidentRow[];
  fines: VehicleFineRow[];
  importRolledBack: boolean;
};
