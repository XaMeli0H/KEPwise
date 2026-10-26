// Сырые данные досье сотрудника — зеркало data.ts досье машины. Каждый тип строки —
// ровно те колонки, которые выбирает сборщик (collect-server.ts); имена таблиц и
// nullability сверены с локальной базой 20.09 (`\d <table>`).
// Метки времени (timestamptz) отдаются как пришли: перевод в календарный день компании
// делают построители разделов, не сборщик.
import type { PersonRow } from "@/lib/reports/people";
import type { BriefingCategory, BriefingParticipantStatus, BriefingStatus, DocumentType, EmploymentType, JobRole } from "@/types/database";
import type { EmployeeDossierRights } from "./params";

export type EmployeeRow = {
  id: string; organization_id: string; full_name: string; employee_code: string | null;
  job_role: JobRole; employment_type: EmploymentType; is_driver: boolean; is_active: boolean; is_flex: boolean;
  employed_since: string | null; internship_started_on: string | null; employed_until: string | null;
  termination_type: string | null; extra_km: number | null;
  archived_at: string | null; archive_reason: string | null; created_at: string;
};

export type LeaveRow = { id: string; leave_type: string; status: string; starts_on: string; ends_on: string; note: string };
export type SickLeaveRow = { id: string; starts_on: string; ends_on: string | null; note: string };

export type FineRow = {
  id: string; vehicle_id: string | null; plate_text?: string; occurred_at: string; kind: string; amount: number | null;
  authority: string; case_number: string; forwarded_on: string | null; paid_on: string | null;
  appealed_on: string | null; driver_id: string | null; driver_name: string; driver_unresolved: boolean;
  voided_at: string | null; void_reason: string | null;
};

/**
 * ДТП водителя. Данных ВТОРОЙ стороны здесь нет и быть не должно: это личное дело
 * человека, а не дело о страховом случае — там своё место (карточка ДТП, Unfallbericht).
 */
export type AccidentRow = {
  id: string; vehicle_id: string; occurred_at: string; fault: string;
  insurer_reported_on: string | null; settled_on: string | null; report_path: string | null;
  voided_at: string | null; location_text: string;
};

export type AssignmentRow = { id: string; vehicle_id: string; assigned_at: string; released_at: string | null; start_known: boolean; end_known: boolean };
export type HandoverRow = {
  id: string; vehicle_id: string; from_employee_id: string | null; to_employee_id: string | null;
  odometer_km: number; reason: string; reason_note: string | null; submitted_at: string | null;
  /** Исправление пробега акта (221) — собирается из журнала пробега, не из строки акта. */
  odometer_fix?: { correctKm: number | null; reason: string } | null;
};
export type CardHandoverRow = { id: string; card_id: string; action: "issued" | "returned"; occurred_on: string; note: string };
export type DocumentRow = { id: string; doc_type: DocumentType; number: string | null; issued_on: string | null; expires_on: string | null; file_path: string | null };

/** Участие в ведомости инструктажа вместе с её шапкой (join по briefing_id). */
export type BriefingRow = {
  participant_id: string; briefing_id: string; category: BriefingCategory; title: string;
  briefing_date: string; briefing_status: BriefingStatus; participant_status: BriefingParticipantStatus;
  signed_at: string | null; cycle_months: number;
};

export type VehicleLabelRow = { id: string; plate_number: string };
export type CardLabelRow = { id: string; card_number: string };
export type TourRow = { id: string; tour_number: string; zone: string | null; is_active: boolean };

export type EmployeeDossierData = {
  employee: EmployeeRow;
  /**
   * Права, с которыми сборщик читал: построители обязаны отличать «нет записей» от
   * «читать было нельзя». Без этого больничные провайдера печатались бы как
   * «не внесено» — уверенная ложь вместо честного «в этой выгрузке их нет».
   */
  rights: EmployeeDossierRights;
  company: { id: string; name: string; timezone: string; vacationWeek: string | null; federalState: string | null };
  /** id организации компании → имя локации. */
  locationNames: Map<string, string>;
  /** Люди для имён: вторая сторона передач и сам сотрудник. */
  people: PersonRow[];
  /** Машины компании для подписи госномером («B-KE 1234») в штрафах, ДТП и передачах. */
  vehicles: VehicleLabelRow[];
  cards: CardLabelRow[];
  /** Машины, закреплённые за человеком сейчас. */
  currentVehicleIds: string[];
  tours: TourRow[];
  leaves: LeaveRow[];
  sickLeaves: SickLeaveRow[];
  fines: FineRow[];
  accidents: AccidentRow[];
  assignments: AssignmentRow[];
  handovers: HandoverRow[];
  cardHandovers: CardHandoverRow[];
  documents: DocumentRow[];
  briefings: BriefingRow[];
};
