// Типы для схемы осмотра фургона (5 сторон: перед, зад, левая, правая, крыша).
//
// При интеграции сверьте с вашим src/types/database.ts — после того как
// накатите supabase/migrations/vehicle_inspections.sql и перегенерируете
// типы (`supabase gen types typescript`), таблицы vehicle_inspections /
// vehicle_inspection_damages там появятся автоматически. Эти интерфейсы —
// ручной вариант на случай, если генерация ещё не подключена.

export type VehicleView = 'front' | 'rear' | 'left' | 'right' | 'top'

export type DamageSeverity = 'light' | 'medium' | 'severe'

export type DamageType = 'scratch' | 'dent' | 'chip' | 'glass_crack' | 'rust' | 'other'

/** zone — легаси-метка на всю панель; point/line/stroke — точечная геометрия. */
export type MarkKind = 'zone' | 'point' | 'line' | 'stroke'

/** Точка в координатах viewBox отображаемого вида (как видит пользователь). */
export interface SketchPoint {
  x: number
  y: number
}

export interface DamageMark {
  view: VehicleView
  zoneId: string
  label: string
  markKind: MarkKind
  damageType?: DamageType | null
  points?: SketchPoint[] | null
  severity?: DamageSeverity | null
  comment?: string | null
  photoUrl?: string | null
  /** Происхождение метки: предложена ИИ и подтверждена человеком — 'ai'. */
  source?: 'manual' | 'ai'
}

export interface VehicleInspectionRow {
  id: string
  vehicle_id: string
  created_by: string | null
  status: 'draft' | 'submitted'
  created_at: string
  submitted_at: string | null
  /**
   * 'transfer' — снимок открытых повреждений, перенесённый передачей из связанной
   * фирмы (237): это не акт осмотра, в актах и счётчиках его нет.
   */
  origin: 'inspection' | 'transfer'
}

export interface VehicleInspectionDamageRow {
  id: string
  inspection_id: string
  view: VehicleView
  zone_id: string
  label: string
  damage_type: DamageType | null
  mark_kind: MarkKind
  points: SketchPoint[] | null
  source: 'manual' | 'ai'
  severity: DamageSeverity | null
  comment: string | null
  photo_url: string | null
  created_at: string
}

/**
 * Что вышло с записью расхода кузовного ремонта в Веркштат: `recorded` — записано;
 * `no_right` — у человека нет права на мастерскую, ничего не записано; `failed` — запись
 * не удалась. Кузовной ремонт сохранён при любом значении.
 */
export type BodyRepairWorkshopRecord = 'recorded' | 'no_right' | 'failed'

export interface SaveInspectionResult {
  success: boolean
  inspectionId?: string
  error?: string
  /** Только у кузовного ремонта (`createBodyRepair`). */
  workshopRecord?: BodyRepairWorkshopRecord
}

// --- Сессии осмотра (Ф2) и кузовной ремонт (Ф3) ---

export type SignatureRole = 'driver' | 'inspector' | 'witness'

export type DamageResolution = 'repaired' | 'replaced'

/** Подпись из мастера: PNG-канвас как data URL, загружается на сервере в Storage. */
export interface SignatureInput {
  role: SignatureRole
  name: string
  dataUrl: string
}

/** Полный черновик сессии осмотра, отправляется одним server action. */
export interface InspectionSessionPayload {
  marks: DamageMark[]
  culpritEmployeeId: string | null
  culpritNote: string | null
  signatures: SignatureInput[]
  repairCostEstimate: number | null
  estimateNote: string | null
}

export interface RepairItemInput {
  markId: string
  resolution: DamageResolution
}

export interface BodyRepairPayload {
  items: RepairItemInput[]
  note: string | null
  /** Фактическая стоимость ремонта, € (оценка живёт на осмотре). */
  actualCost: number | null
}

export interface VehicleDamageSignatureRow {
  id: string
  inspection_id: string
  role: SignatureRole
  signer_employee_id: string | null
  signer_user_id: string | null
  signer_name: string
  signature_path: string
  signed_at: string
}

export interface VehicleDamageRepairRow {
  id: string
  vehicle_id: string
  created_by: string | null
  note: string | null
  actual_cost: number | null
  repaired_at: string
  created_at: string
}

export interface VehicleDamageRepairItemRow {
  id: string
  repair_id: string
  mark_id: string
  resolution: DamageResolution
  created_at: string
}
